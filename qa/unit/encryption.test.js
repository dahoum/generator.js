'use strict';

/**
 * @file Tests for encrypted sites on the side of the build: generator.yaml
 * with its exceptions and recipients, the master secret, the keys, the
 * envelopes and the recipient pages, the public page, the encrypted pages and
 * files, the links of the recipients and the command line.
 */

const assert = require('node:assert');
const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const subject = require('../helpers/subject.js');
const fixtures = require('../helpers/fixtures.js');
const sister = require('../helpers/sister.js');

const generator = subject.generator;

/**
 * A master secret of 40 characters.
 * @type {string}
 */
const SECRET = 'a master secret of at least 32 characters';

/**
 * generator.yaml of the site olivaenergy/technology: a public page, a recipient page, one recipient.
 * @type {string}
 */
const TECHNOLOGY_SETTINGS = [
  'encrypted: true',
  'exceptions:',
  '  index.html: public',
  '  welcome.html: recipient',
  'recipients:',
  '  - name: Ivor',
  '    family: Jüchtern',
  '    mail: ij@ivorjuechtern.de',
  '',
].join('\n');

/**
 * generator.yaml without exceptions: every page is encrypted.
 * @type {string}
 */
const WITHOUT_EXCEPTIONS = 'encrypted: true\nrecipients:\n  - name: Ivor\n    family: Jüchtern\n    mail: ij@ivorjuechtern.de\n';

/**
 * Ivor Jüchtern, the recipient of TECHNOLOGY_SETTINGS, as parseSiteSettings reads the recipient.
 * @type {Object}
 */
const IVOR = { name: 'Ivor', family: 'Jüchtern', mail: 'ij@ivorjuechtern.de', line: 6 };

/**
 * The exceptions of TECHNOLOGY_SETTINGS.
 * @type {Array<Object>}
 */
const TECHNOLOGY_EXCEPTIONS = [{ name: 'index.html', kind: 'public', line: 3 }, { name: 'welcome.html', kind: 'recipient', line: 4 }];

/**
 * Parse generator.yaml text and expect an error.
 *
 * @param {string} text - Contents of generator.yaml.
 * @param {string} message - The expected message.
 * @returns {void}
 */
function assertSettingsError(text, message) {
  assert.throws(
    /**
     * Parse the text.
     *
     * @returns {void}
     */
    function parse() {
      generator.parseSiteSettings(text);
    },
    { message: message },
    JSON.stringify(text)
  );
}

/**
 * Decrypt data made by encryptData with Node's own AES-256-GCM.
 *
 * @param {Buffer} key - The key.
 * @param {Buffer} data - Nonce, ciphertext and tag.
 * @returns {Buffer} The plain data.
 */
function decrypt(key, data) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(data.length - 16));
  return Buffer.concat([decipher.update(data.subarray(12, data.length - 16)), decipher.final()]);
}

/**
 * The data a page passes to the loader.
 *
 * @param {string} page - A page with the loader.
 * @returns {{envelopes: Object<string, string>, welcomes: Object<string, string>, page: string}} The data.
 */
function pageData(page) {
  const call = 'return loadEncryptedPage(window, ';
  const start = page.indexOf(call) + call.length;
  return JSON.parse(page.slice(start, page.indexOf(');\n})();\n</script>', start)));
}

/**
 * A page without its loader script: what the page shows without a key.
 *
 * @param {string} page - A page with the loader.
 * @returns {string} The page, with the script element and its line end taken out.
 */
function withoutScript(page) {
  return page.slice(0, page.indexOf('<script>\n')) + page.slice(page.indexOf('\n</script>') + '\n</script>\n'.length);
}

/**
 * Settings for a site in a temporary directory.
 *
 * @param {string} root - Site root.
 * @param {Object<string, (string|undefined)>} environment - Environment variables.
 * @returns {Object} Settings as resolveOptions returns them.
 */
function settingsFor(root, environment) {
  return generator.resolveOptions({ rootDir: root, logger: fixtures.recordingLogger(), environment: environment });
}

/**
 * Read every file below a directory.
 *
 * @param {string} directory - The directory.
 * @returns {Map<string, Buffer>} Contents per path relative to the directory, with forward slashes, sorted.
 */
function readTree(directory) {
  const files = new Map();

  /**
   * Visit one directory.
   *
   * @param {string} folder - The directory.
   * @returns {void}
   */
  function visit(folder) {
    for (const name of fs.readdirSync(folder).sort()) {
      const file = path.join(folder, name);
      if (fs.statSync(file).isDirectory()) {
        visit(file);
      } else {
        files.set(path.relative(directory, file).split(path.sep).join('/'), fs.readFileSync(file));
      }
    }
  }

  visit(directory);
  return files;
}

/**
 * Run a function with a different working directory.
 *
 * @param {string} directory - Working directory to use.
 * @param {() => any} action - Code to run.
 * @returns {*} What the action returns.
 */
function inDirectory(directory, action) {
  const previous = process.cwd();
  process.chdir(directory);
  try {
    return action();
  } finally {
    process.chdir(previous);
  }
}

/**
 * The example site of the other tests, with generator.yaml, the public page and the welcome page of the technology site.
 *
 * @returns {string} The site's root directory.
 */
function makeEncryptedSite() {
  const root = fixtures.makeSite();
  fixtures.writeFiles(root, {
    'generator.yaml': TECHNOLOGY_SETTINGS,
    'templates/index.html': fixtures.PUBLIC_TEMPLATE,
    'templates/welcome.html': fixtures.WELCOME_TEMPLATE,
  });
  return root;
}

/**
 * The file of the technology site and the smallest valid files are read correctly.
 *
 * @returns {void}
 */
function readsValidSettings() {
  assert.deepStrictEqual(generator.parseSiteSettings(TECHNOLOGY_SETTINGS), {
    encrypted: true,
    keys: 'fixed',
    exceptions: TECHNOLOGY_EXCEPTIONS,
    recipients: [IVOR],
  });
  assert.deepStrictEqual(generator.parseSiteSettings(''), { encrypted: null, keys: 'fixed', exceptions: [], recipients: [] });
  assert.deepStrictEqual(generator.parseSiteSettings('encrypted: false'), { encrypted: false, keys: 'fixed', exceptions: [], recipients: [] });
  assert.deepStrictEqual(generator.parseSiteSettings('recipients:\nexceptions:\nencrypted: true\n'), { encrypted: true, keys: 'fixed', exceptions: [], recipients: [] });
  assert.deepStrictEqual(
    generator.parseSiteSettings(
      [
        '﻿# Who may read the site',
        '',
        'recipients:   # the list',
        '- name: "Jüchtern, Ivor"  # double quotes',
        '  family: Jüchtern',
        '  mail: \'IJ@IvorJuechtern.de\'',
        '   ',
        '  # a comment inside the list',
        '-   family: Example',
        '    name: Anna#1',
        '    mail: anna@example.com   ',
        'exceptions:',
        '    404.html: public  # the page for unknown addresses',
        '',
        '    # a comment inside the map',
        '    my-welcome_2.html: "recipient"',
        'encrypted: false # for now',
      ].join('\r\n')
    ),
    {
      encrypted: false,
      keys: 'fixed',
      exceptions: [{ name: '404.html', kind: 'public', line: 13 }, { name: 'my-welcome_2.html', kind: 'recipient', line: 16 }],
      recipients: [
        { name: 'Jüchtern, Ivor', family: 'Jüchtern', mail: 'IJ@IvorJuechtern.de', line: 4 },
        { name: 'Anna#1', family: 'Example', mail: 'anna@example.com', line: 9 },
      ],
    }
  );
  assert.deepStrictEqual(generator.parseSiteSettings('exceptions:\n  index.html: public\n').exceptions, [{ name: 'index.html', kind: 'public', line: 2 }]);
}
test('parseSiteSettings reads exceptions, recipients, comments, quotes and Windows line ends', readsValidSettings);

/**
 * Lines that are not settings, or settings that are not valid, stop with the line number.
 *
 * @returns {void}
 */
function refusesInvalidSettings() {
  const notUnderstood = ': not understood (see "Encrypted sites" in the README of generator.js).';
  const nameAndFamily = '  - name: A\n    family: B\n';
  const cases = [
    ['encrypted: yes', 'generator.yaml, line 1: encrypted must be true or false.'],
    ['encrypted:', 'generator.yaml, line 1: encrypted must be true or false.'],
    ['encrypted: True', 'generator.yaml, line 1: encrypted must be true or false.'],
    ['encrypted: true\nencrypted: false', 'generator.yaml, line 2: encrypted is set twice.'],
    ['recipients:\nrecipients:', 'generator.yaml, line 2: recipients is set twice.'],
    ['exceptions:\nexceptions:', 'generator.yaml, line 2: exceptions is set twice.'],
    ['recipients: ij@ivorjuechtern.de', 'generator.yaml, line 1: the recipients follow on the next lines.'],
    ['exceptions: index.html', 'generator.yaml, line 1: the exceptions follow on the next lines.'],
    ['recipients: []', 'generator.yaml, line 1' + notUnderstood],
    ['encrypt: true', 'generator.yaml, line 1: unknown setting "encrypt".'],
    ['\n# comment\nEncrypted: true', 'generator.yaml, line 3: unknown setting "Encrypted".'],
    ['index.html: public', 'generator.yaml, line 1: unknown setting "index.html".'],
    ['encrypted:true', 'generator.yaml, line 1' + notUnderstood],
    ['---\npublish: true\nencrypted: true', 'generator.yaml, line 1' + notUnderstood],
    ['just some text', 'generator.yaml, line 1' + notUnderstood],
    ['encrypted: true\n- name: A\n  mail: a@b.c', 'generator.yaml, line 2' + notUnderstood],
    ['- name: A\n  mail: a@b.c', 'generator.yaml, line 1' + notUnderstood],
    ['exceptions:\n- index.html: public', 'generator.yaml, line 2' + notUnderstood],
    ['encrypted: true\n  index.html: public', 'generator.yaml, line 2' + notUnderstood],
    ['recipients:\n  name: A', 'generator.yaml, line 2' + notUnderstood],
    ['recipients:\n  - name: A\n   mail: a@b.c', 'generator.yaml, line 3' + notUnderstood],
    ['recipients:\n  - name: A\n     mail: a@b.c', 'generator.yaml, line 3' + notUnderstood],
    ['recipients:\n' + nameAndFamily + '    mail: a@b.c\nencrypted: true\n    name: B', 'generator.yaml, line 6' + notUnderstood],
    ['recipients:\n' + nameAndFamily + '    mail: a@b.c\nexceptions:\n    name: B', 'generator.yaml, line 6: unknown kind of name: an exception is public or recipient.'],
    ['recipients:\n\t- name: A', 'generator.yaml, line 2' + notUnderstood],
    ['recipients:\n  -name: A', 'generator.yaml, line 2' + notUnderstood],
    ['exceptions:\n  pages/a.html: public', 'generator.yaml, line 2' + notUnderstood],
    ['exceptions:\n  index.html: public\n    welcome.html: recipient', 'generator.yaml, line 3' + notUnderstood],
    ['exceptions:\n    index.html: public\n  welcome.html: recipient', 'generator.yaml, line 3' + notUnderstood],
    ['exceptions:\n  index.html: open', 'generator.yaml, line 2: unknown kind of index.html: an exception is public or recipient.'],
    ['exceptions:\n  index.html:', 'generator.yaml, line 2: unknown kind of index.html: an exception is public or recipient.'],
    ['exceptions:\n  index.html: public\n  index.html: recipient', 'generator.yaml, line 3: index.html is set twice.'],
    ['exceptions:\n  index.html: public\n  start.html: public', 'generator.yaml, line 3: more than one public page: index.html is public already.'],
    [
      'exceptions:\n  a.html: recipient\n  index.html: public\n  b.html: recipient',
      'generator.yaml, line 4: more than one recipient page: a.html is recipient already.',
    ],
    ['exceptions:\n  welcome.html: recipient', 'generator.yaml, line 2: the recipient page is shown on the public page, and no page is public.'],
    ['recipients:\n' + nameAndFamily + '    email: a@b.c', 'generator.yaml, line 4: unknown field "email": a recipient has a name, a family and a mail.'],
    ['recipients:\n  - mail: a@b.c\n    Name: A', 'generator.yaml, line 3: unknown field "Name": a recipient has a name, a family and a mail.'],
    ['recipients:\n  - name:\n    mail: a@b.c', 'generator.yaml, line 2: name is empty.'],
    ['recipients:\n  - name: A\n    family:   # none', 'generator.yaml, line 3: family is empty.'],
    ['recipients:\n' + nameAndFamily + '    mail: # none', 'generator.yaml, line 4: mail is empty.'],
    ['recipients:\n  - name: A\n    name: B', 'generator.yaml, line 3: name is set twice.'],
    ['recipients:\n' + nameAndFamily + '    family: C', 'generator.yaml, line 4: family is set twice.'],
    ['recipients:\n  - mail: a@b.c\n    mail: a@b.c', 'generator.yaml, line 3: mail is set twice.'],
    ['recipients:\n  - name: {a: b}', 'generator.yaml, line 2' + notUnderstood],
    ['recipients:\n  - family: B\n    mail: a@b.c', 'generator.yaml, line 2: the recipient has no name.'],
    ['recipients:\n  - name: A\n    mail: a@b.c', 'generator.yaml, line 2: the recipient has no family name.'],
    ['recipients:\n' + nameAndFamily, 'generator.yaml, line 2: the recipient has no valid mail address.'],
    ['recipients:\n\n' + nameAndFamily + '    mail: not-a-mail', 'generator.yaml, line 3: the recipient has no valid mail address.'],
    ['recipients:\n' + nameAndFamily + '    mail: a @b.c', 'generator.yaml, line 2: the recipient has no valid mail address.'],
    ['recipients:\n' + nameAndFamily + '    mail: a@b@c', 'generator.yaml, line 2: the recipient has no valid mail address.'],
    ['recipients:\n' + nameAndFamily + '    mail: @b.c', 'generator.yaml, line 4' + notUnderstood],
    ['recipients:\n' + nameAndFamily + '    mail: a@', 'generator.yaml, line 2: the recipient has no valid mail address.'],
    [
      'recipients:\n' + nameAndFamily + '    mail: a@b.c\n' + nameAndFamily + '    mail: b@b.c\n' + nameAndFamily + '    mail: A@B.C',
      'generator.yaml, line 8: the mail address of this recipient is already on line 2.',
    ],
  ];
  for (const entry of cases) {
    assertSettingsError(entry[0], entry[1]);
  }
}
test('parseSiteSettings names the line of every mistake', refusesInvalidSettings);

/**
 * Values: plain text, quotes, comments; everything YAML would read differently is refused.
 *
 * @returns {void}
 */
function settingValues() {
  assert.strictEqual(generator.settingsValue(undefined, 1), '');
  assert.strictEqual(generator.settingsValue('', 1), '');
  assert.strictEqual(generator.settingsValue('# only a comment', 1), '');
  assert.strictEqual(generator.settingsValue('Ivor Jüchtern', 1), 'Ivor Jüchtern');
  assert.strictEqual(generator.settingsValue('Ivor Jüchtern   # a comment', 1), 'Ivor Jüchtern');
  assert.strictEqual(generator.settingsValue('a#b c', 1), 'a#b c');
  assert.strictEqual(generator.settingsValue('a:b', 1), 'a:b');
  assert.strictEqual(generator.settingsValue('trailing   ', 1), 'trailing');
  assert.strictEqual(generator.settingsValue('"a, b: #c"', 1), 'a, b: #c');
  assert.strictEqual(generator.settingsValue('"quoted"   # comment', 1), 'quoted');
  assert.strictEqual(generator.settingsValue('""', 1), '');
  assert.strictEqual(generator.settingsValue('\'single "quoted"\'', 1), 'single "quoted"');
  assert.strictEqual(generator.settingsValue('\'\'', 1), '');
  const refused = [
    '[a, b]', ']', '{a: b}', '}', '&anchor value', '*alias', '!tag value', '| block', '> folded', '- item', '? key',
    ': value', ', comma', '%directive', '@at', '`backtick', '"a\\"b"', '"open', '\'it\'\'s\'', '\'open', '"a" b',
    'a: b', 'value:', 'a:  b',
  ];
  for (const text of refused) {
    assert.throws(
      /**
       * Read the value.
       *
       * @returns {void}
       */
      function read() {
        generator.settingsValue(text, 7);
      },
      { message: 'generator.yaml, line 7: not understood (see "Encrypted sites" in the README of generator.js).' },
      text
    );
  }
}
test('settingsValue reads plain and quoted text and refuses other YAML', settingValues);

/**
 * The fields of a recipient, the exceptions and the checks of the lists, one by one.
 *
 * @returns {void}
 */
function fieldsAndExceptions() {
  const recipient = { name: '', family: '', mail: '', line: 2 };
  generator.setRecipientField(recipient, 'name', 'A', 2);
  generator.setRecipientField(recipient, 'family', 'B', 3);
  generator.setRecipientField(recipient, 'mail', 'a@b.c', 4);
  assert.deepStrictEqual(recipient, { name: 'A', family: 'B', mail: 'a@b.c', line: 2 });
  generator.checkRecipients([]);
  generator.checkRecipients([recipient, { name: 'A', family: 'B', mail: 'b@b.c', line: 5 }]);
  assert.strictEqual(generator.settingsError(12, 'why.').message, 'generator.yaml, line 12: why.');

  const exceptions = [];
  generator.addException(exceptions, 'index.html', 'public', 3);
  generator.addException(exceptions, 'welcome.html', 'recipient', 4);
  assert.deepStrictEqual(exceptions, TECHNOLOGY_EXCEPTIONS);
  assert.strictEqual(generator.exceptionOf(exceptions, 'public'), exceptions[0]);
  assert.strictEqual(generator.exceptionOf(exceptions, 'recipient'), exceptions[1]);
  assert.strictEqual(generator.exceptionOf([exceptions[1]], 'public'), null);
  assert.strictEqual(generator.exceptionOf([], 'recipient'), null);
}
test('setRecipientField, checkRecipients, addException and exceptionOf', fieldsAndExceptions);

/**
 * Without generator.yaml, or with encrypted: false, the site is built plain; the secret and the templates are checked.
 *
 * @returns {void}
 */
function readingEncryption() {
  const root = fixtures.tempDir();
  assert.strictEqual(generator.readEncryption(settingsFor(root, {})), null);

  fs.writeFileSync(path.join(root, 'generator.yaml'), 'encrypted: false\nexceptions:\n  missing.html: public\n');
  assert.strictEqual(generator.readEncryption(settingsFor(root, {})), null);

  fs.writeFileSync(path.join(root, 'generator.yaml'), WITHOUT_EXCEPTIONS);
  assert.deepStrictEqual(generator.readEncryption(settingsFor(root, { GENERATOR_SECRET: SECRET })), {
    secret: SECRET,
    month: '',
    recipients: [{ name: 'Ivor', family: 'Jüchtern', mail: 'ij@ivorjuechtern.de', line: 3 }],
    exceptions: [],
  });
  const exactly32 = '0123456789abcdef0123456789abcdef';
  assert.strictEqual(generator.readEncryption(settingsFor(root, { GENERATOR_SECRET: exactly32 })).secret, exactly32);
  assert.strictEqual(generator.readEncryption(settingsFor(root, { GENERATOR_SECRET: ' \t' + exactly32 + '\n' })).secret, exactly32);

  fixtures.writeFiles(root, { 'generator.yaml': TECHNOLOGY_SETTINGS, 'templates/index.html': '', 'templates/welcome.html': '' });
  assert.deepStrictEqual(generator.readEncryption(settingsFor(root, { GENERATOR_SECRET: SECRET })), {
    secret: SECRET,
    month: '',
    recipients: [IVOR],
    exceptions: TECHNOLOGY_EXCEPTIONS,
  });

  const secretMessage =
    'generator.yaml says "encrypted: true", so the build needs the master secret in the environment variable ' +
    'GENERATOR_SECRET, at least 32 characters long. Make one with: ' +
    'node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64url\'))"';
  /** @type {Array<[string, Object<string, string>, string]>} */
  const cases = [
    [WITHOUT_EXCEPTIONS, {}, secretMessage],
    [WITHOUT_EXCEPTIONS, { GENERATOR_SECRET: '' }, secretMessage],
    [WITHOUT_EXCEPTIONS, { GENERATOR_SECRET: exactly32.slice(1) }, secretMessage],
    [WITHOUT_EXCEPTIONS, { GENERATOR_SECRET: '  ' + exactly32.slice(1) + '  ' }, secretMessage],
    ['encrypted: true\n', { GENERATOR_SECRET: SECRET }, 'generator.yaml says "encrypted: true" but lists no recipients.'],
    [
      'recipients:\n  - name: A\n    family: B\n    mail: a@b.c\n',
      { GENERATOR_SECRET: SECRET },
      'generator.yaml must say "encrypted: true" or "encrypted: false".',
    ],
    ['encrypted: maybe\n', { GENERATOR_SECRET: SECRET }, 'generator.yaml, line 1: encrypted must be true or false.'],
    [
      TECHNOLOGY_SETTINGS.replace('welcome.html', 'letter.html'),
      { GENERATOR_SECRET: SECRET },
      'generator.yaml, line 4: the template letter.html is not in ' + path.join(root, 'templates') + '/.',
    ],
  ];
  for (const entry of cases) {
    fs.writeFileSync(path.join(root, 'generator.yaml'), entry[0]);
    assert.throws(
      /**
       * Read the settings of the case.
       *
       * @returns {void}
       */
      function read() {
        generator.readEncryption(settingsFor(root, entry[1]));
      },
      { message: entry[2] }
    );
  }
}
test('readEncryption reads generator.yaml and checks the master secret and the templates', readingEncryption);

/**
 * The key of a recipient depends on the secret and the mail address, not on its capitals.
 *
 * @returns {void}
 */
function recipientKeys() {
  const key = generator.recipientKey(SECRET, 'ij@ivorjuechtern.de');
  assert.strictEqual(key.toString('hex'), 'e20a36156ae99adb782aecbecfd9d96c9dd75c7d68a28e7c406331e1d099ba2f');
  assert.deepStrictEqual(key, crypto.createHmac('sha256', SECRET).update('generator.js recipient key ij@ivorjuechtern.de').digest());
  assert.deepStrictEqual(generator.recipientKey(SECRET, 'IJ@IvorJuechtern.DE'), key);
  assert.notDeepStrictEqual(generator.recipientKey(SECRET, 'ij@ivorjuechtern.d'), key);
  assert.notDeepStrictEqual(generator.recipientKey(SECRET + '!', 'ij@ivorjuechtern.de'), key);
  assert.strictEqual(generator.envelopeId(Buffer.alloc(32)), 'Zmh6rfhivXc');
  assert.strictEqual(generator.envelopeId(key), crypto.createHash('sha256').update(key).digest().subarray(0, 8).toString('base64url'));
}
test('recipientKey is an HMAC of the mail address; envelopeId is a short hash of the key', recipientKeys);

/**
 * encryptData uses AES-256-GCM with a fresh nonce for every call.
 *
 * @returns {void}
 */
function encryptingData() {
  const key = crypto.randomBytes(32);
  const plain = Buffer.from('Ein geheimer Text, äöü');
  const first = generator.encryptData(key, plain);
  const second = generator.encryptData(key, plain);
  assert.strictEqual(first.length, 12 + plain.length + 16);
  assert.deepStrictEqual(decrypt(key, first), plain);
  assert.deepStrictEqual(decrypt(key, second), plain);
  assert.notDeepStrictEqual(first.subarray(0, 12), second.subarray(0, 12));
  assert.deepStrictEqual(decrypt(key, generator.encryptData(key, Buffer.alloc(0))), Buffer.alloc(0));
}
test('encryptData encrypts with AES-256-GCM and a random nonce', encryptingData);

/**
 * The recipient page holds the fields of one recipient, escaped for HTML.
 *
 * @returns {void}
 */
function recipientPages() {
  const template = '<html lang="{{lang}}"><a href="{{root}}home.html">{{name}} {{family}}</a> {{mail}} {{name}} {{other}}</html>';
  assert.strictEqual(
    generator.recipientPage(template, { name: '<A & "B">', family: 'C\'D', mail: 'a@b.c', line: 2 }, 'nl'),
    '<html lang="nl"><a href="home.html">&lt;A &amp; &quot;B&quot;&gt; C\'D</a> a@b.c &lt;A &amp; &quot;B&quot;&gt; {{other}}</html>'
  );
  assert.strictEqual(
    generator.recipientPage(fixtures.WELCOME_TEMPLATE, IVOR, 'en'),
    fixtures.WELCOME_TEMPLATE.split('{{lang}}').join('en').split('{{root}}').join('').split('{{name}}').join('Ivor')
      .split('{{family}}').join('Jüchtern').split('{{mail}}').join('ij@ivorjuechtern.de')
  );
}
test('recipientPage fills the template with the fields of one recipient', recipientPages);

/**
 * Every recipient gets an envelope of 60 bytes and a recipient page, both with the key of the recipient alone.
 *
 * @returns {void}
 */
function sealingForRecipients() {
  const contentKey = crypto.randomBytes(32);
  const anna = { name: 'Anna', family: 'Example', mail: 'Anna@Example.com', line: 9 };
  const encryption = { secret: SECRET, month: '', recipients: [IVOR, anna], exceptions: [] };
  const template = '<h1>{{name}}</h1>';
  const sealed = generator.sealForRecipients(contentKey, encryption, template, 'en');
  const ivorKey = generator.recipientKey(SECRET, 'ij@ivorjuechtern.de');
  const annaKey = generator.recipientKey(SECRET, 'anna@example.com');
  const ids = [generator.envelopeId(ivorKey), generator.envelopeId(annaKey)];
  assert.deepStrictEqual(Object.keys(sealed), ['envelopes', 'welcomes']);
  assert.deepStrictEqual(Object.keys(sealed.envelopes), ids);
  assert.deepStrictEqual(Object.keys(sealed.welcomes), ids);
  const pairs = [[ivorKey, ids[0], '<h1>Ivor</h1>', annaKey], [annaKey, ids[1], '<h1>Anna</h1>', ivorKey]];
  for (const entry of pairs) {
    const envelope = Buffer.from(sealed.envelopes[entry[1]], 'base64url');
    assert.strictEqual(envelope.length, 60);
    assert.strictEqual(envelope.toString('base64url'), sealed.envelopes[entry[1]]);
    assert.deepStrictEqual(decrypt(entry[0], envelope), contentKey);
    const welcome = Buffer.from(sealed.welcomes[entry[1]], 'base64url');
    assert.strictEqual(decrypt(entry[0], welcome).toString(), entry[2]);
    assert.throws(
      /**
       * Read the recipient page with the key of the other recipient.
       *
       * @returns {void}
       */
      function readWithOtherKey() {
        decrypt(entry[3], welcome);
      },
      /unable to authenticate data/
    );
  }
  const withoutTemplate = generator.sealForRecipients(contentKey, encryption, null, 'en');
  assert.deepStrictEqual(Object.keys(withoutTemplate.envelopes), ids);
  assert.deepStrictEqual(withoutTemplate.welcomes, {});
  assert.deepStrictEqual(generator.sealForRecipients(contentKey, { secret: SECRET, month: '', recipients: [], exceptions: [] }, template, 'en'), { envelopes: {}, welcomes: {} });
}
test('sealForRecipients gives every recipient an envelope and a recipient page of their own', sealingForRecipients);

/**
 * The script of a page: the functions of the loader and the call, nothing else.
 *
 * @returns {void}
 */
function loaderScriptText() {
  const data = { envelopes: { Zmh6rfhivXc: 'ZW52ZWxvcGU' }, welcomes: {}, page: 'cGFnZQ' };
  const sources = [];
  for (const loaderFunction of generator.LOADER_FUNCTIONS) {
    sources.push(loaderFunction.toString());
  }
  const script = generator.loaderScript(data);
  assert.strictEqual(
    script,
    '<script>\n(function () {\n\'use strict\';\n' + sources.join('\n') +
      '\nreturn loadEncryptedPage(window, {"envelopes":{"Zmh6rfhivXc":"ZW52ZWxvcGU"},"welcomes":{},"page":"cGFnZQ"});\n})();\n</script>'
  );
  const names = [];
  for (const loaderFunction of generator.LOADER_FUNCTIONS) {
    names.push(loaderFunction.name);
  }
  assert.deepStrictEqual(names, [
    'characterCode', 'decodeBase64Url', 'encodeBase64Url', 'keyInFragment', 'keyFromLink', 'reloadForKey', 'keptKey', 'decryptData',
    'openEnvelope', 'decryptReference', 'replaceReference', 'decryptReferences', 'styleSheetLoaded', 'styleSheetsLoaded',
    'loadEncryptedPage',
  ]);
  const body = script.slice('<script>\n'.length, script.length - '\n</script>'.length);
  assert.strictEqual(/<\/?script|<!--|-->/i.test(body), false);
  assert.strictEqual(/(?:src|href)\s*=/.test(script), false);
  assert.strictEqual(/https?:/.test(script), false);
  new vm.Script(body, { filename: 'loader.js' });
}
test('loaderScript writes the loader functions and the call into a script element', loaderScriptText);

/**
 * Lines go after the start of the head and before the end of the body; the helpers of the build.
 *
 * @returns {void}
 */
function pageHelpers() {
  assert.strictEqual(generator.insertAfterHeadStart('<html><head><title>T</title></head></html>', '<base>'), '<html><head>\n<base><title>T</title></head></html>');
  assert.strictEqual(generator.insertAfterHeadStart('<HEAD lang="en">\n<title>T</title>', '<base>'), '<HEAD lang="en">\n<base>\n<title>T</title>');
  assert.strictEqual(generator.insertAfterHeadStart('<header></header><head></head>', 'x'), '<header></header><head>\nx</head>');
  assert.strictEqual(generator.insertBeforeBodyEnd('<body>a</body>\n<!-- </body> -->b</body>\n</html>', 'S'), '<body>a</body>\n<!-- </body> -->bS\n</body>\n</html>');
  assert.strictEqual(generator.rootOf('/site/public/index.html', '/site/public'), '');
  assert.strictEqual(generator.rootOf('/site/public/a/b/page.html', '/site/public'), '../../');
  assert.strictEqual(generator.rootOf('/site/public/english/a/page.html', '/site/public/english'), '../');
  const languages = [{ code: 'de', path: '' }, { code: 'en', path: 'english' }];
  assert.strictEqual(generator.siteLanguage(generator.resolveOptions({ defaultLang: 'nl' })), 'nl');
  assert.strictEqual(generator.siteLanguage(generator.resolveOptions({ defaultLang: 'nl', languages: languages })), 'de');
  assert.deepStrictEqual(generator.languageFolders(generator.resolveOptions({})), ['']);
  assert.deepStrictEqual(generator.languageFolders(generator.resolveOptions({ languages: languages })), ['', 'english']);
  const logger = fixtures.recordingLogger();
  generator.reportLeftovers('{{a}} {{b}} {{a}}', 'welcome.html', logger);
  generator.reportLeftovers('none', 'index.html', logger);
  assert.deepStrictEqual(logger.warnings, ['WARNING: Unfilled placeholder(s) {{a}}, {{b}} in welcome.html']);
}
test('insertAfterHeadStart, insertBeforeBodyEnd, rootOf, siteLanguage, languageFolders and reportLeftovers', pageHelpers);

/**
 * The public pages are found in the build, in every language; without one, the visible page is empty.
 *
 * @returns {void}
 */
function readingPublicPages() {
  const root = fixtures.tempDir();
  const buildDir = path.join(root, 'public');
  const page = '<html><head></head><body>Public</body></html>';
  fixtures.writeFiles(root, { 'public/index.html': page, 'public/english/index.html': page + ' ', 'public/other/index.html': 'x' });
  const single = generator.resolveOptions({ rootDir: root });
  const publicPage = { name: 'index.html', kind: 'public', line: 3 };
  assert.deepStrictEqual(generator.readPublicPages(single, publicPage), {
    shells: new Map([[buildDir, page]]),
    files: new Set([path.join(buildDir, 'index.html')]),
  });
  const multilingual = generator.resolveOptions({ rootDir: root, languages: [{ code: 'de', path: '' }, { code: 'en', path: 'english' }] });
  assert.deepStrictEqual(generator.readPublicPages(multilingual, publicPage), {
    shells: new Map([[buildDir, page], [path.join(buildDir, 'english'), page + ' ']]),
    files: new Set([path.join(buildDir, 'index.html'), path.join(buildDir, 'english', 'index.html')]),
  });
  assert.deepStrictEqual(generator.readPublicPages(single, null), { shells: new Map([[buildDir, generator.readPublicPages(single, null).shells.get(buildDir)]]), files: new Set() });
  assert.strictEqual(
    generator.readPublicPages(single, null).shells.get(buildDir),
    '<!DOCTYPE html>\n<html>\n<head>\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1.0">\n</head>\n<body>\n</body>\n</html>\n'
  );

  const notBuilt = { name: 'home.html', kind: 'public', line: 3 };
  const cases = [
    [notBuilt, 'The public page home.html was not built: generator.yaml names it public, but the build has no home.html at the top of the site.'],
    [{ name: 'nohead.html', kind: 'public', line: 3 }, 'The public page nohead.html needs <head> and </body>: the encrypted pages are put into it.'],
    [{ name: 'nobody.html', kind: 'public', line: 3 }, 'The public page nobody.html needs <head> and </body>: the encrypted pages are put into it.'],
  ];
  fixtures.writeFiles(root, { 'public/nohead.html': '<html><body></body></html>', 'public/nobody.html': '<html><head></head><body></html>' });
  for (const entry of cases) {
    assert.throws(
      /**
       * Read the public pages of the case.
       *
       * @returns {void}
       */
      function read() {
        generator.readPublicPages(single, entry[0]);
      },
      { message: entry[1] }
    );
  }
}
test('readPublicPages finds the public pages, or uses the empty page', readingPublicPages);

/**
 * The encrypted form of a page: the visible page of its folder, a base for its links, and the loader.
 *
 * @returns {void}
 */
function encryptedPages() {
  const contentKey = crypto.randomBytes(32);
  const buildDir = path.join(fixtures.tempDir(), 'public');
  const englishDir = path.join(buildDir, 'english');
  const context = {
    contentKey: contentKey,
    envelopes: { Zmh6rfhivXc: 'ZW52ZWxvcGU' },
    publics: {
      shells: new Map([[buildDir, '<html><head>\n<title>P</title></head><body>Public</body></html>'], [englishDir, '<html><HEAD lang="en"></HEAD><body>English</body></html>']]),
      files: new Set(),
    },
  };
  const page = Buffer.from('<html><title>Kunde X</title><img src="images/a.jpg"></html>');
  const cases = [
    [path.join(buildDir, 'index.html'), '<html><head>\n<meta name="robots" content="noindex">\n<title>P</title></head><body>Public'],
    [path.join(buildDir, 'cat', 'a', 'page.html'), '<html><head>\n<base href="../../">\n<meta name="robots" content="noindex">\n<title>P</title></head><body>Public'],
    [path.join(englishDir, 'index.html'), '<html><HEAD lang="en">\n<meta name="robots" content="noindex"></HEAD><body>English'],
    [path.join(englishDir, 'energy', 'grid.html'), '<html><HEAD lang="en">\n<base href="../">\n<meta name="robots" content="noindex"></HEAD><body>English'],
  ];
  for (const entry of cases) {
    const result = generator.encryptedPage(page, entry[0], context);
    const data = pageData(result);
    assert.deepStrictEqual(Object.keys(data), ['envelopes', 'welcomes', 'page']);
    assert.deepStrictEqual(data.envelopes, context.envelopes);
    assert.deepStrictEqual(data.welcomes, {});
    assert.deepStrictEqual(decrypt(contentKey, Buffer.from(data.page, 'base64url')), page);
    assert.strictEqual(result, entry[1] + generator.loaderScript(data) + '\n</body></html>', entry[0]);
    assert.strictEqual(result.includes('Kunde X'), false);
  }
}
test('encryptedPage puts the encrypted page into the visible page of its folder', encryptedPages);

/**
 * Pages become encrypted pages, other files their encrypted bytes; public pages, style.css and fonts/ stay plain.
 *
 * @returns {void}
 */
function encryptingDirectories() {
  const root = fixtures.tempDir();
  const buildDir = path.join(root, 'public');
  const plain = {
    'style.css': 'body{}',
    'fonts/a.woff2': 'font',
    'fonts/sub/b.woff2': 'font b',
    'index.html': '<html><head></head><body>Public</body></html>',
    'start.html': '<p>Start</p>',
    'cat/page.html': '<p>Seite</p>',
    'cat/style.css': 'nested style',
    'cat/page/pdfs/report.pdf': 'pdf',
    'images/fonts/x.png': 'not a font',
    'images/logo.svg': '<svg></svg>',
    'data.bin': Buffer.from([0, 1, 2, 255]),
  };
  /** @type {Object<string, (string|Buffer)>} */
  const written = {};
  for (const name of Object.keys(plain)) {
    written['public/' + name] = plain[name];
  }
  fixtures.writeFiles(root, written);
  const contentKey = crypto.randomBytes(32);
  const stats = { pages: 0, files: 0 };
  const context = {
    contentKey: contentKey,
    envelopes: { Zmh6rfhivXc: 'ZW52ZWxvcGU' },
    publics: { shells: new Map([[buildDir, plain['index.html']]]), files: new Set([path.join(buildDir, 'index.html')]) },
  };
  generator.encryptDirectory(buildDir, true, context, stats);
  assert.deepStrictEqual(stats, { pages: 2, files: 5 });
  const tree = readTree(buildDir);
  assert.deepStrictEqual(Array.from(tree.keys()), [
    'cat/page/pdfs/report.pdf', 'cat/page.html', 'cat/style.css', 'data.bin', 'fonts/a.woff2', 'fonts/sub/b.woff2',
    'images/fonts/x.png', 'images/logo.svg', 'index.html', 'start.html', 'style.css',
  ]);
  for (const name of ['style.css', 'fonts/a.woff2', 'fonts/sub/b.woff2', 'index.html']) {
    assert.deepStrictEqual(tree.get(name), Buffer.from(plain[name]), name);
  }
  for (const name of ['cat/page/pdfs/report.pdf', 'cat/style.css', 'data.bin', 'images/fonts/x.png', 'images/logo.svg']) {
    assert.deepStrictEqual(decrypt(contentKey, tree.get(name)), Buffer.from(plain[name]), name);
  }
  for (const name of ['start.html', 'cat/page.html']) {
    const page = tree.get(name).toString();
    assert.ok(page.startsWith('<html><head>\n'), name);
    assert.ok(withoutScript(page).endsWith('<body>Public</body></html>'), name);
    assert.deepStrictEqual(decrypt(contentKey, Buffer.from(pageData(page).page, 'base64url')), Buffer.from(plain[name]), name);
  }
}
test('encryptDirectory encrypts every file but the public pages, style.css and fonts/', encryptingDirectories);

/**
 * encryptBuild keeps the public page, gives it the recipient pages, logs only numbers, and leaves no plain site on failure.
 *
 * @returns {void}
 */
function encryptingBuilds() {
  const root = fixtures.tempDir();
  const publicPage = '<html><head></head><body>Public</body></html>';
  fixtures.writeFiles(root, {
    'public/index.html': publicPage,
    'public/home.html': '<p>Home</p>',
    'public/a.pdf': 'pdf',
    'public/style.css': '',
    'templates/welcome.html': '<p>{{name}} {{family}} {{other}}</p>',
  });
  const settings = settingsFor(root, {});
  const ivor = { name: 'Ivor', family: 'Jüchtern', mail: 'ij@ivorjuechtern.de', line: 6 };
  const encryption = { secret: SECRET, month: '', recipients: [ivor, { name: 'Anna', family: 'Example', mail: 'a@b.c', line: 9 }], exceptions: TECHNOLOGY_EXCEPTIONS };
  generator.encryptBuild(settings, encryption);
  assert.deepStrictEqual(settings.logger.logs, ['Encrypted 1 page(s) and 1 other file(s) for 2 recipient(s); 1 public page(s), style.css and fonts/ stay plain.']);
  assert.deepStrictEqual(settings.logger.warnings, ['WARNING: Unfilled placeholder(s) {{other}} in welcome.html']);

  const index = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  assert.strictEqual(withoutScript(index), publicPage);
  const data = pageData(index);
  const key = generator.recipientKey(SECRET, 'ij@ivorjuechtern.de');
  const id = generator.envelopeId(key);
  assert.strictEqual(data.page, '');
  assert.deepStrictEqual(Object.keys(data.welcomes), Object.keys(data.envelopes));
  assert.strictEqual(decrypt(key, Buffer.from(data.welcomes[id], 'base64url')).toString(), '<p>Ivor Jüchtern {{other}}</p>');
  const contentKey = decrypt(key, Buffer.from(data.envelopes[id], 'base64url'));
  assert.deepStrictEqual(decrypt(contentKey, fs.readFileSync(path.join(root, 'public', 'a.pdf'))), Buffer.from('pdf'));
  const home = fs.readFileSync(path.join(root, 'public', 'home.html'), 'utf8');
  assert.deepStrictEqual(pageData(home).envelopes, data.envelopes);
  assert.deepStrictEqual(decrypt(contentKey, Buffer.from(pageData(home).page, 'base64url')).toString(), '<p>Home</p>');

  fixtures.writeFiles(root, { 'public/index.html': publicPage, 'public/home.html': '<p>Home</p>' });
  const withoutRecipientPage = settingsFor(root, {});
  generator.encryptBuild(withoutRecipientPage, { secret: SECRET, month: '', recipients: [ivor], exceptions: [TECHNOLOGY_EXCEPTIONS[0]] });
  assert.deepStrictEqual(pageData(fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8')).welcomes, {});
  assert.deepStrictEqual(withoutRecipientPage.logger.warnings, []);

  fixtures.writeFiles(root, { 'public/index.html': publicPage });
  const withoutPublicPage = settingsFor(root, {});
  generator.encryptBuild(withoutPublicPage, { secret: SECRET, month: '', recipients: [ivor], exceptions: [] });
  assert.ok(fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8').startsWith('<!DOCTYPE html>\n<html>\n<head>\n<meta name="robots" content="noindex">\n'));
  assert.ok(withoutPublicPage.logger.logs[0].endsWith('; 0 public page(s), style.css and fonts/ stay plain.'));

  fixtures.writeFiles(root, { 'public/index.html': publicPage });
  fs.symlinkSync(path.join(root, 'missing'), path.join(root, 'public', 'broken.jpg'));
  assert.throws(
    /**
     * Encrypt a build directory with a file that cannot be read.
     *
     * @returns {void}
     */
    function encryptBroken() {
      generator.encryptBuild(settings, encryption);
    },
    { code: 'ENOENT' }
  );
  assert.strictEqual(fs.existsSync(path.join(root, 'public')), false);

  fixtures.writeFiles(root, { 'public/start.html': '<p>Start</p>' });
  assert.throws(
    /**
     * Encrypt a build without its public page.
     *
     * @returns {void}
     */
    function encryptWithoutPublicPage() {
      generator.encryptBuild(settings, encryption);
    },
    { message: 'The public page index.html was not built: generator.yaml names it public, but the build has no index.html at the top of the site.' }
  );
  assert.strictEqual(fs.existsSync(path.join(root, 'public')), false);

  assert.throws(
    /**
     * Encrypt a build directory that does not exist.
     *
     * @returns {void}
     */
    function encryptMissing() {
      generator.encryptBuild(settings, { secret: SECRET, month: '', recipients: [ivor], exceptions: [] });
    },
    { code: 'ENOENT', syscall: 'scandir' }
  );
}
test('encryptBuild keeps the public page, reports numbers only and leaves no plain site behind', encryptingBuilds);

/**
 * With encrypted: false the build is the same as without generator.yaml, byte for byte, also with the master secret set.
 *
 * @returns {void}
 */
function plainWhenNotEncrypted() {
  const withoutFile = fixtures.makeSite();
  const withFile = fixtures.makeSite();
  fs.writeFileSync(path.join(withFile, 'generator.yaml'), TECHNOLOGY_SETTINGS.replace('encrypted: true', 'encrypted: false'));
  const firstLogger = fixtures.recordingLogger();
  const secondLogger = fixtures.recordingLogger();
  generator.generateSite({ rootDir: withoutFile, siteUrl: 'https://example.com', logger: firstLogger, environment: {} });
  generator.generateSite({ rootDir: withFile, siteUrl: 'https://example.com', logger: secondLogger, environment: { GENERATOR_SECRET: SECRET } });
  assert.deepStrictEqual(readTree(path.join(withFile, 'public')), readTree(path.join(withoutFile, 'public')));
  assert.deepStrictEqual(secondLogger.logs, firstLogger.logs.map(
    /**
     * The log line with the build directory of the second site.
     *
     * @param {string} line - A line of the first log.
     * @returns {string} The line for the second site.
     */
    function forSecondSite(line) {
      return line.split(withoutFile).join(withFile);
    }
  ));
}
test('generateSite builds plain, byte for byte, with encrypted: false', plainWhenNotEncrypted);

/**
 * Mistakes in generator.yaml, a missing template or a missing secret stop the build before the build directory is touched.
 *
 * @returns {void}
 */
function stopsBeforeTheBuild() {
  /** @type {Array<[string, Object<string, string>, RegExp]>} */
  const cases = [
    [TECHNOLOGY_SETTINGS, {}, /GENERATOR_SECRET/],
    ['encrypted: true\nrecipients:\n  - name: A\n    family: B\n', { GENERATOR_SECRET: SECRET }, /line 3: the recipient has no valid mail address/],
    ['encrypted: on\n', { GENERATOR_SECRET: SECRET }, /line 1: encrypted must be true or false/],
    [TECHNOLOGY_SETTINGS.replace('welcome.html', 'letter.html'), { GENERATOR_SECRET: SECRET }, /line 4: the template letter.html is not in/],
  ];
  for (const entry of cases) {
    const root = makeEncryptedSite();
    fixtures.writeFiles(root, { 'generator.yaml': entry[0], 'public/keep.txt': 'keep' });
    assert.throws(
      /**
       * Build the site of the case.
       *
       * @returns {void}
       */
      function build() {
        generator.generateSite({ rootDir: root, logger: fixtures.recordingLogger(), environment: entry[1] });
      },
      entry[2]
    );
    assert.deepStrictEqual(fs.readdirSync(path.join(root, 'public')), ['keep.txt']);
  }
}
test('generateSite stops before the build when encryption cannot be done', stopsBeforeTheBuild);

/**
 * The message that GENERATOR_SECRET is set but generator.yaml is missing, as the build prints it.
 *
 * @param {string} root - The site's root directory.
 * @returns {string} The message.
 */
function secretWithoutSettingsMessage(root) {
  return 'GENERATOR_SECRET is set, but the site in ' + root + ' has no generator.yaml: the build stops, so that an ' +
    'encrypted site is never published unencrypted. Restore generator.yaml, or build without GENERATOR_SECRET.';
}

/**
 * An alarm stands between empty lines, in red on a terminal and without colour codes elsewhere.
 *
 * @returns {void}
 */
function alarms() {
  assert.strictEqual(generator.alarmText('Stop.', true), '\n\u001b[31mStop.\u001b[0m\n');
  assert.strictEqual(generator.alarmText('Stop.', false), '\nStop.\n');
}
test('alarmText puts an empty line before and after the message, and red on a terminal', alarms);

/**
 * With GENERATOR_SECRET set and no generator.yaml, the build stops before the build directory is touched, with an alarm.
 *
 * @returns {void}
 */
function secretWithoutSettings() {
  const cases = [[false, '\n'], [true, '\n\u001b[31m']];
  for (const entry of cases) {
    const root = fixtures.makeSite();
    fixtures.writeFiles(root, { 'public/keep.txt': 'keep' });
    const logger = fixtures.recordingLogger();
    const message = secretWithoutSettingsMessage(root);
    assert.throws(
      /**
       * Build the site with the master secret and without generator.yaml.
       *
       * @returns {void}
       */
      function build() {
        generator.generateSite({ rootDir: root, logger: logger, terminal: entry[0], environment: { GENERATOR_SECRET: SECRET } });
      },
      { message: message, printed: true }
    );
    assert.deepStrictEqual(logger.errors, [generator.alarmText(message, entry[0])]);
    assert.ok(logger.errors[0].startsWith(entry[1] + 'GENERATOR_SECRET is set'));
    assert.deepStrictEqual(logger.logs, []);
    assert.deepStrictEqual(fs.readdirSync(path.join(root, 'public')), ['keep.txt']);
  }

  // An empty secret is no secret, and generator.yaml decides when it exists.
  const environments = [{}, { GENERATOR_SECRET: '' }, { GENERATOR_SECRET: ' \n' }];
  for (const environment of environments) {
    const root = fixtures.makeSite();
    const logger = fixtures.recordingLogger();
    generator.generateSite({ rootDir: root, logger: logger, environment: environment });
    assert.deepStrictEqual(logger.errors, [], JSON.stringify(environment));
    assert.ok(fs.existsSync(path.join(root, 'public', 'index.html')), JSON.stringify(environment));
  }
  const settings = settingsFor(makeEncryptedSite(), { GENERATOR_SECRET: SECRET });
  generator.assertSettingsForSecret(settings);
  assert.deepStrictEqual(settings.logger.errors, []);
}
test('generateSite refuses a site without generator.yaml while GENERATOR_SECRET is set', secretWithoutSettings);

/**
 * runCli prints the alarm once, not again as an error; `node generator.js` prints it to the standard error stream.
 *
 * @returns {void}
 */
function secretWithoutSettingsOnTheCommandLine() {
  const root = fixtures.makeSite();
  const logger = fixtures.recordingLogger();
  const code = inDirectory(root,
    /**
     * Build the site with the master secret and without generator.yaml.
     *
     * @returns {number} The exit code.
     */
    function build() {
      return generator.runCli([], { GENERATOR_SECRET: SECRET }, logger);
    }
  );
  const message = secretWithoutSettingsMessage(fs.realpathSync(root));
  assert.strictEqual(code, 1);
  assert.deepStrictEqual(logger.errors, [generator.alarmText(message, process.stderr.isTTY === true)]);

  const environment = Object.assign({}, process.env, { GENERATOR_SECRET: SECRET });
  const spawned = childProcess.spawnSync(process.execPath, [subject.subjectPath()], { cwd: root, env: environment, encoding: 'utf8' });
  assert.strictEqual(spawned.status, 1);
  assert.strictEqual(spawned.stderr, '\n' + message + '\n\n');
  assert.strictEqual(spawned.stdout, '');
  assert.strictEqual(fs.existsSync(path.join(root, 'public')), false);
}
test('the command line prints the refusal once, between empty lines', secretWithoutSettingsOnTheCommandLine);

/**
 * When nothing is built, nothing is encrypted, and an earlier build stays as it is.
 *
 * @returns {void}
 */
function nothingToEncrypt() {
  const root = makeEncryptedSite();
  sister.removeByList(path.join(root, 'content'));
  fixtures.writeFiles(root, { 'content/a/b/b.md': 'no frontmatter', 'public/keep.txt': 'keep' });
  const logger = fixtures.recordingLogger();
  assert.strictEqual(generator.generateSite({ rootDir: root, logger: logger, environment: { GENERATOR_SECRET: SECRET } }), null);
  assert.strictEqual(fs.readFileSync(path.join(root, 'public', 'keep.txt'), 'utf8'), 'keep');
  assert.deepStrictEqual(logger.logs, ['No publishable .md files found in ' + path.join(root, 'content') + '/']);

  const fresh = makeEncryptedSite();
  sister.removeByList(path.join(fresh, 'content'));
  const freshLogger = fixtures.recordingLogger();
  assert.strictEqual(generator.generateSite({ rootDir: fresh, logger: freshLogger, environment: { GENERATOR_SECRET: SECRET } }), null);
  assert.deepStrictEqual(freshLogger.logs, ['Created ' + path.join(fresh, 'content') + '/ — add your .md files here.']);
}
test('generateSite encrypts nothing when nothing is built', nothingToEncrypt);

/**
 * The links of the recipients: the invitation to the address of the site, or a link to a page.
 *
 * @returns {void}
 */
function linksOfRecipients() {
  const root = fixtures.tempDir();
  fs.writeFileSync(path.join(root, 'generator.yaml'), WITHOUT_EXCEPTIONS + '  - name: Anna\n    family: Example\n    mail: Anna@Example.com\n');
  const environment = { GENERATOR_SECRET: SECRET };
  const ivorKey = Buffer.from('e20a36156ae99adb782aecbecfd9d96c9dd75c7d68a28e7c406331e1d099ba2f', 'hex').toString('base64url');
  const annaKey = generator.recipientKey(SECRET, 'anna@example.com').toString('base64url');
  assert.deepStrictEqual(generator.recipientLinks({ rootDir: root, siteUrl: 'https://tech.example/', environment: environment }), [
    { name: 'Ivor', family: 'Jüchtern', mail: 'ij@ivorjuechtern.de', link: 'https://tech.example/#' + ivorKey },
    { name: 'Anna', family: 'Example', mail: 'Anna@Example.com', link: 'https://tech.example/#' + annaKey },
  ]);
  const pages = [
    ['home.html', 'https://tech.example/home.html#'],
    ['/home.html', 'https://tech.example/home.html#'],
    ['cat/über uns.html', 'https://tech.example/cat/%C3%BCber%20uns.html#'],
    ['', 'https://tech.example/#'],
  ];
  for (const entry of pages) {
    const links = generator.recipientLinks({ rootDir: root, siteUrl: 'https://tech.example', environment: environment }, entry[0]);
    assert.strictEqual(links[0].link, entry[1] + ivorKey, entry[0]);
    assert.strictEqual(links[1].link, entry[1] + annaKey, entry[0]);
  }
  assert.throws(
    /**
     * Ask for the links without the address of the site.
     *
     * @returns {void}
     */
    function withoutAddress() {
      generator.recipientLinks({ rootDir: root, environment: environment });
    },
    { message: 'The links need the address of the site: set SITE_URL, or pass siteUrl.' }
  );
  assert.throws(
    /**
     * Ask for the links without the master secret.
     *
     * @returns {void}
     */
    function withoutSecret() {
      generator.recipientLinks({ rootDir: root, siteUrl: 'https://tech.example', environment: {} });
    },
    /GENERATOR_SECRET/
  );
  fs.writeFileSync(path.join(root, 'generator.yaml'), 'encrypted: false\n');
  assert.throws(
    /**
     * Ask for the links of a site that is not encrypted.
     *
     * @returns {void}
     */
    function notEncrypted() {
      generator.recipientLinks({ rootDir: root, siteUrl: 'https://tech.example', environment: environment });
    },
    { message: 'The site in ' + root + ' is not encrypted: it has no generator.yaml that says "encrypted: true".' }
  );
}
test('recipientLinks gives every recipient the invitation, or a link to a page', linksOfRecipients);

/**
 * runCli --links prints the links and builds nothing; a build prints no name, mail, key or link.
 *
 * @returns {void}
 */
function commandLineLinks() {
  const root = makeEncryptedSite();
  const environment = { SITE_URL: 'https://tech.example', GENERATOR_SECRET: SECRET };
  const key = generator.recipientKey(SECRET, 'ij@ivorjuechtern.de').toString('base64url');
  const cases = [
    [['--links'], 'Ivor Jüchtern <ij@ivorjuechtern.de>: https://tech.example/#' + key],
    [['--links', 'home.html'], 'Ivor Jüchtern <ij@ivorjuechtern.de>: https://tech.example/home.html#' + key],
  ];
  for (const entry of cases) {
    const logger = fixtures.recordingLogger();
    const code = inDirectory(root,
      /**
       * Print the links of the case.
       *
       * @returns {number} The exit code.
       */
      function printLinks() {
        return generator.runCli(entry[0], environment, logger);
      }
    );
    assert.strictEqual(code, 0);
    assert.deepStrictEqual(logger.logs, [entry[1]]);
    assert.deepStrictEqual(logger.errors, []);
    assert.strictEqual(fs.existsSync(path.join(root, 'public')), false);
  }

  const failing = fixtures.recordingLogger();
  const failed = inDirectory(root,
    /**
     * Print the links without the address of the site.
     *
     * @returns {number} The exit code.
     */
    function printWithoutAddress() {
      return generator.runCli(['--links'], { GENERATOR_SECRET: SECRET }, failing);
    }
  );
  assert.strictEqual(failed, 1);
  assert.deepStrictEqual(failing.errors, ['Error: The links need the address of the site: set SITE_URL, or pass siteUrl.']);

  const building = fixtures.recordingLogger();
  const built = inDirectory(root,
    /**
     * Build the encrypted site.
     *
     * @returns {number} The exit code.
     */
    function build() {
      return generator.runCli([], environment, building);
    }
  );
  assert.strictEqual(built, 0);
  const everything = building.logs.concat(building.warnings, building.errors).join('\n');
  assert.ok(everything.includes('Encrypted 3 page(s) and 6 other file(s) for 1 recipient(s); 1 public page(s), style.css and fonts/ stay plain.'));
  for (const secret of [key, SECRET, 'ij@ivorjuechtern.de', 'Ivor', 'Jüchtern', '#key=']) {
    assert.strictEqual(everything.includes(secret), false, secret);
  }
}
test('runCli --links prints the links of the recipients; the build prints none', commandLineLinks);

/**
 * The README gives the personal links without `key=`, and keeps the old form only as the form that still opens the site.
 *
 * @returns {void}
 */
function readmeLinks() {
  const readme = fs.readFileSync(path.join(__dirname, '..', '..', 'README.md'), 'utf8');
  assert.ok(readme.includes('The invitation, `<siteUrl>/#<key>`, opens'));
  assert.ok(readme.includes('such as `<siteUrl>/home.html#<key>` in a newsletter'));
  assert.ok(readme.includes('a key is exactly 43 characters of base64url'));
  assert.ok(readme.includes('https://example.com/#…`'));
  assert.strictEqual(readme.split('#key=').length, 2);
  assert.ok(readme.includes('links before 1.12.0, `#key=<key>`, still opens the site'));
}
test('the README gives the personal links without key=', readmeLinks);

/**
 * `node generator.js --links` prints the links; `node generator.js` builds the encrypted site.
 *
 * @returns {void}
 */
function commandLineProcess() {
  const root = makeEncryptedSite();
  const environment = Object.assign({}, process.env, { SITE_URL: 'https://tech.example', GENERATOR_SECRET: SECRET });
  const key = generator.recipientKey(SECRET, 'ij@ivorjuechtern.de').toString('base64url');
  const links = childProcess.spawnSync(process.execPath, [subject.subjectPath(), '--links', 'home.html'], { cwd: root, env: environment, encoding: 'utf8' });
  assert.strictEqual(links.status, 0);
  assert.strictEqual(links.stdout, 'Ivor Jüchtern <ij@ivorjuechtern.de>: https://tech.example/home.html#' + key + '\n');
  assert.strictEqual(fs.existsSync(path.join(root, 'public')), false);

  const build = childProcess.spawnSync(process.execPath, [subject.subjectPath()], { cwd: root, env: environment, encoding: 'utf8' });
  assert.strictEqual(build.status, 0);
  assert.ok(build.stdout.includes('Encrypted 3 page(s)'));
  assert.ok(fs.readFileSync(path.join(root, 'public', 'cat', 'a-first.html'), 'utf8').includes('<base href="../">'));

  const unknown = childProcess.spawnSync(process.execPath, [subject.subjectPath(), '--link'], { cwd: root, env: environment, encoding: 'utf8' });
  assert.strictEqual(unknown.status, 1);
  assert.ok(unknown.stderr.startsWith('Error: Unknown argument(s) --link'));
}
test('node generator.js --links prints the links and builds nothing', commandLineProcess);

/**
 * The monthly key: an HMAC of the month and the mail address, other than the fixed key and other in every month.
 *
 * @returns {void}
 */
function monthlyKeys() {
  const key = generator.monthlyRecipientKey(SECRET, 'IJ@IvorJuechtern.de', '2026-12');
  assert.deepStrictEqual(key, crypto.createHmac('sha256', SECRET).update('generator.js recipient key 2026-12 ij@ivorjuechtern.de').digest());
  assert.strictEqual(key.length, 32);
  assert.notDeepStrictEqual(key, generator.recipientKey(SECRET, 'ij@ivorjuechtern.de'));
  assert.notDeepStrictEqual(key, generator.monthlyRecipientKey(SECRET, 'ij@ivorjuechtern.de', '2027-01'));
  assert.notDeepStrictEqual(key, generator.monthlyRecipientKey(SECRET + '!', 'ij@ivorjuechtern.de', '2026-12'));
  assert.notDeepStrictEqual(key, generator.monthlyRecipientKey(SECRET, 'anna@example.com', '2026-12'));
  assert.strictEqual(
    generator.recipientKey(SECRET, 'ij@ivorjuechtern.de').toString('hex'),
    'e20a36156ae99adb782aecbecfd9d96c9dd75c7d68a28e7c406331e1d099ba2f'
  );
}
test('monthlyRecipientKey is an HMAC of the month and the mail address; the fixed key stays', monthlyKeys);

/**
 * The month of the build is the month in Berlin, also at the turn of a month and of a year.
 *
 * @returns {void}
 */
function monthsInBerlin() {
  /** @type {Array<[string, string]>} */
  const moments = [
    ['2026-12-10T12:00:00Z', '2026-12'],
    ['2026-11-30T22:59:59Z', '2026-11'],
    ['2026-11-30T23:30:00Z', '2026-12'],
    ['2026-12-31T22:59:59Z', '2026-12'],
    ['2026-12-31T23:30:00Z', '2027-01'],
    ['2026-07-31T21:59:59Z', '2026-07'],
    ['2026-07-31T22:00:00Z', '2026-08'],
  ];
  const localZone = process.env.TZ;
  try {
    for (const zone of ['UTC', 'America/New_York', 'Asia/Tokyo']) {
      process.env.TZ = zone;
      for (const entry of moments) {
        assert.strictEqual(generator.buildMonth(new Date(entry[0])), entry[1], zone + ' ' + entry[0]);
      }
    }
  } finally {
    if (localZone === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = localZone;
    }
  }
  const lastDay = new Date('2026-11-30T23:30:00Z');
  assert.strictEqual(generator.keyMonth({}, lastDay), '2026-12');
  assert.strictEqual(generator.keyMonth({ GENERATOR_MONTH: '' }, lastDay), '2026-12');
  assert.strictEqual(generator.keyMonth({ GENERATOR_MONTH: '2025-01' }, lastDay), '2025-01');
  assert.strictEqual(generator.keyMonth({ GENERATOR_MONTH: '2025-10' }, lastDay), '2025-10');
  for (const named of ['2026-13', '2026-00', '2026-1', ' 2026-12', '2026-12 ', '26-12', '2026/12', 'x2026-12']) {
    assert.throws(
      /**
       * Read a month that is no month.
       *
       * @returns {void}
       */
      function read() {
        generator.keyMonth({ GENERATOR_MONTH: named }, lastDay);
      },
      { message: 'GENERATOR_MONTH must name a month as YYYY-MM, such as 2026-12.' },
      named
    );
  }
}
test('buildMonth is the month in Berlin; keyMonth takes GENERATOR_MONTH first', monthsInBerlin);

/**
 * keys: monthly in generator.yaml: the keys of the month, in the build, in the links and in the log; an unknown value stops.
 *
 * @returns {void}
 */
function monthlySites() {
  const root = fixtures.makeTechnologySite();
  const monthly = TECHNOLOGY_SETTINGS.replace('encrypted: true', 'encrypted: true\nkeys: monthly');
  assert.strictEqual(generator.parseSiteSettings(monthly).keys, 'monthly');
  assert.strictEqual(generator.parseSiteSettings('keys: fixed\n').keys, 'fixed');
  for (const entry of [['keys: weekly\n', 1], ['encrypted: true\nkeys:\n', 2], ['keys: fixed\nkeys: monthly\n', 2]]) {
    assert.throws(
      /**
       * Read a value of keys that is not known.
       *
       * @returns {void}
       */
      function read() {
        generator.parseSiteSettings(String(entry[0]));
      },
      { message: new RegExp('^generator\\.yaml, line ' + String(entry[1]) + ': keys ') }
    );
  }
  fs.writeFileSync(path.join(root, 'generator.yaml'), monthly);
  const environment = { GENERATOR_SECRET: SECRET, GENERATOR_MONTH: '2026-12' };
  const settings = settingsFor(root, environment);
  assert.strictEqual(generator.readEncryption(settings).month, '2026-12');
  const thisMonth = generator.buildMonth(new Date());
  assert.strictEqual(generator.readEncryption(settingsFor(root, { GENERATOR_SECRET: SECRET })).month, thisMonth);

  const logger = fixtures.recordingLogger();
  const links = generator.recipientLinks({ rootDir: root, siteUrl: 'https://tech.example', environment: environment, logger: logger });
  const key = generator.monthlyRecipientKey(SECRET, 'ij@ivorjuechtern.de', '2026-12');
  assert.strictEqual(links[0].link, 'https://tech.example/#' + key.toString('base64url'));
  assert.deepStrictEqual(logger.logs, ['Monthly keys of 2026-12.']);

  const buildLogger = fixtures.recordingLogger();
  generator.generateSite({ rootDir: root, siteUrl: 'https://tech.example', logger: buildLogger, environment: environment });
  assert.strictEqual(buildLogger.logs[buildLogger.logs.length - 1], 'Monthly keys of 2026-12.');
  for (const line of buildLogger.logs) {
    assert.ok(!line.includes(key.toString('base64url')), line);
  }
  const index = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  assert.ok(index.includes(generator.envelopeId(key)));
  assert.ok(!index.includes(generator.envelopeId(generator.recipientKey(SECRET, 'ij@ivorjuechtern.de'))));
  assert.ok(!index.includes(generator.envelopeId(generator.monthlyRecipientKey(SECRET, 'ij@ivorjuechtern.de', '2027-01'))));

  const fixedLogger = fixtures.recordingLogger();
  fs.writeFileSync(path.join(root, 'generator.yaml'), TECHNOLOGY_SETTINGS);
  generator.recipientLinks({ rootDir: root, siteUrl: 'https://tech.example', environment: environment, logger: fixedLogger });
  assert.deepStrictEqual(fixedLogger.logs, []);
}
test('keys: monthly gives the keys of the month to the build and the links, and names the month in the log', monthlySites);

/**
 * The README documents the monthly keys.
 *
 * @returns {void}
 */
function readmeOfMonthlyKeys() {
  const readme = fs.readFileSync(path.join(__dirname, '..', '..', 'README.md'), 'utf8');
  for (const text of ['keys: monthly', 'GENERATOR_MONTH', 'Europe/Berlin', 'generator.js recipient key <YYYY-MM> <mail>']) {
    assert.ok(readme.includes(text), text);
  }
}
test('the README documents keys: monthly', readmeOfMonthlyKeys);
