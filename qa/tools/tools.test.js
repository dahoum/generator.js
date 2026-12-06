'use strict';

/**
 * @file Tests for the QA tools: tokenizer, mutation operators, mutation runner helpers, and the web server of the
 * real browsers.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');

const tokenizer = require('./tokenizer.js');
const mutators = require('./mutators.js');
const mutation = require('./mutation.js');
const realBrowsers = require('./real-browsers.js');
const fixtures = require('../helpers/fixtures.js');

/**
 * Compact form of tokens for comparisons.
 *
 * @param {string} source - Source text.
 * @returns {Array<string>} `type:value` for every token.
 */
function compact(source) {
  const result = [];
  for (const token of tokenizer.tokenize(source)) {
    result.push(token.type + ':' + token.value);
  }
  return result;
}

/**
 * Division and regular expressions are told apart by the previous token.
 *
 * @returns {void}
 */
function divisionAndRegex() {
  assert.deepStrictEqual(compact('a = b / c / d;'), [
    'identifier:a', 'punctuator:=', 'identifier:b', 'punctuator:/', 'identifier:c', 'punctuator:/', 'identifier:d', 'punctuator:;',
  ]);
  assert.deepStrictEqual(compact('x = /a[/]b\\//gi; return /y/;'), [
    'identifier:x', 'punctuator:=', 'regex:/a[/]b\\//gi', 'punctuator:;', 'identifier:return', 'regex:/y/', 'punctuator:;',
  ]);
  assert.deepStrictEqual(compact('(a) / 2'), ['punctuator:(', 'identifier:a', 'punctuator:)', 'punctuator:/', 'number:2']);
}
test('tokenize tells division from regular expressions', divisionAndRegex);

/**
 * Strings, templates with nested expressions, comments and numbers.
 *
 * @returns {void}
 */
function literalsAndComments() {
  assert.deepStrictEqual(compact("'a\\'b' \"c\" `d${ {e: `f${g}`}.e }h` // x\n/* y */ 0xFF 1.5e3 .5"), [
    "string:'a\\'b'", 'string:"c"', 'template:`d${ {e: `f${g}`}.e }h`', 'comment:// x', 'comment:/* y */',
    'number:0xFF', 'number:1.5e3', 'number:.5',
  ]);
  assert.deepStrictEqual(compact('a === b !== c ?. d ?? e => f ... g'), [
    'identifier:a', 'punctuator:===', 'identifier:b', 'punctuator:!==', 'identifier:c', 'punctuator:?.', 'identifier:d',
    'punctuator:??', 'identifier:e', 'punctuator:=>', 'identifier:f', 'punctuator:...', 'identifier:g',
  ]);
}
test('tokenize reads literals, comments and long punctuators', literalsAndComments);

/**
 * Line numbers are 1-based and unreadable input is reported.
 *
 * @returns {void}
 */
function linesAndErrors() {
  const tokens = tokenizer.tokenize('a\n\nb\n  c');
  assert.deepStrictEqual([tokens[0].line, tokens[1].line, tokens[2].line], [1, 3, 4]);
  assert.throws(
    /**
     * Tokenize a string without closing quote.
     *
     * @returns {void}
     */
    function unterminatedString() {
    tokenizer.tokenize("'abc");
  }, /Unterminated string at offset 0/);
  assert.throws(
    /**
     * Tokenize a comment without end.
     *
     * @returns {void}
     */
    function unterminatedComment() {
    tokenizer.tokenize('/* abc');
  }, /Unterminated comment/);
  assert.throws(
    /**
     * Tokenize a character that is not JavaScript.
     *
     * @returns {void}
     */
    function unexpectedCharacter() {
    tokenizer.tokenize('a § b');
  }, /Unexpected character/);
}
test('tokenize reports line numbers and errors', linesAndErrors);

/**
 * matchingBracket finds the partner across nesting.
 *
 * @returns {void}
 */
function brackets() {
  const tokens = tokenizer.significant(tokenizer.tokenize('f(a, [b, (c)], {d: e}) /* x */ ;'));
  assert.strictEqual(tokenizer.matchingBracket(tokens, 1), 17);
  assert.strictEqual(tokenizer.matchingBracket(tokenizer.significant(tokenizer.tokenize('(a')), 0), -1);
}
test('matchingBracket finds the closing bracket', brackets);

/**
 * Describe every mutant of a snippet.
 *
 * @param {string} source - Source text.
 * @returns {Array<string>} `operator: original -> replacement` for each mutant.
 */
function describeMutants(source) {
  const result = [];
  for (const mutant of mutators.generateMutants(source)) {
    result.push(mutant.operator + ': ' + mutant.original + ' -> ' + mutant.replacement);
  }
  return result;
}

/**
 * Each operator produces the expected mutants.
 *
 * @returns {void}
 */
function operators() {
  assert.deepStrictEqual(describeMutants("'use strict';\nconst f = require('fs');\nif (a < b && !c) { x += 1; } else { y = -z * 2; }"), [
    'ConditionalExpression: a < b && !c -> true',
    'ConditionalExpression: a < b && !c -> false',
    'EqualityOperator: < -> <=',
    'EqualityOperator: < -> >=',
    'LogicalOperator: && -> ||',
    'UnaryOperator: ! -> ',
    'BlockStatement: { x += 1; } -> {}',
    'AssignmentOperator: += -> -=',
    'BlockStatement: { y = -z * 2; } -> {}',
    'UnaryOperator: - -> +',
    'ArithmeticOperator: * -> /',
  ]);
  assert.deepStrictEqual(describeMutants("'use strict';\nconst o = { a: [1], b: [], c: '', d: 'x', e: true };\nwhile (false) { g(); }"), [
    "ObjectLiteral: { a: [1], b: [], c: '', d: 'x', e: true } -> {}",
    'ArrayDeclaration: [1] -> []',
    "ArrayDeclaration: [] -> ['Stryker was here']",
    "StringLiteral: '' -> 'Stryker was here!'",
    "StringLiteral: 'x' -> ''",
    'BooleanLiteral: true -> false',
    'ConditionalExpression: false -> false',
    'BooleanLiteral: false -> true',
    'BlockStatement: { g(); } -> {}',
  ]);
  assert.deepStrictEqual(describeMutants("'use strict';\nfor (let i = 0; i < n; i += 1) { a(); }\nfor (const x of y) { b(); }"), [
    'ConditionalExpression: i < n -> false',
    'EqualityOperator: < -> <=',
    'EqualityOperator: < -> >=',
    'AssignmentOperator: += -> -=',
    'BlockStatement: { a(); } -> {}',
    'BlockStatement: { b(); } -> {}',
  ]);
}
test('generateMutants applies every operator', operators);

/**
 * Mutants are applied by replacing exactly their range.
 *
 * @returns {void}
 */
function applying() {
  const source = "'use strict';\nconst a = b === c;";
  const mutant = mutators.generateMutants(source)[0];
  assert.strictEqual(mutators.applyMutant(source, mutant), "'use strict';\nconst a = b !== c;");
  assert.strictEqual(mutant.line, 2);
  assert.strictEqual(mutant.lineText, 'const a = b === c;');
  assert.strictEqual(mutant.id, 1);
}
test('applyMutant replaces the mutated range', applying);

/**
 * Mutants are identified by operator, texts and line content; arguments are parsed.
 *
 * @returns {void}
 */
function runnerHelpers() {
  assert.strictEqual(
    mutation.mutantKey({ operator: 'O', original: 'a', replacement: 'b', lineText: 'x' }),
    'O\u0000a\u0000b\u0000x'
  );
  assert.deepStrictEqual(mutation.parseArguments([]), { rerun: false, firstLine: 1, lastLine: Infinity });
  assert.deepStrictEqual(mutation.parseArguments(['--rerun', '--lines', '10-20']), { rerun: true, firstLine: 10, lastLine: 20 });
  assert.throws(
    /**
     * Parse an unknown argument.
     *
     * @returns {void}
     */
    function unknownArgument() {
    mutation.parseArguments(['--nope']);
  }, /Unknown argument --nope/);
}
test('mutation runner helpers', runnerHelpers);

/**
 * Wait until a process has ended.
 *
 * @param {number} pid - The process id.
 * @returns {Promise<boolean>} True when the process ended within two seconds.
 */
async function processEnds(pid) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      return true;
    }
    await new Promise(
      /**
       * Wait 50 milliseconds.
       *
       * @param {(value: void) => void} resolve - Called after the wait.
       * @returns {void}
       */
      function wait(resolve) {
        setTimeout(resolve, 50);
      }
    );
  }
  return false;
}

/**
 * runTests reports passed and failed runs, gives the tests the sandbox as their
 * temporary directory, and ends a run that loops forever at the timeout, with
 * the process of its test file.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function runningTests() {
  const sandbox = fixtures.tempDir();
  const files = {
    'passes.test.js': "require('node:test')('passes', function passes() { require('fs').writeFileSync('tmpdir.txt', require('os').tmpdir()); });",
    'fails.test.js': "require('node:test')('fails', function fails() { throw new Error('no'); });",
    'loops.test.js': "require('fs').writeFileSync('pid.txt', String(process.pid)); require('node:test')('loops', function loops() { for (;;) {} });",
  };
  fixtures.writeFiles(sandbox, files);
  assert.strictEqual(await mutation.runTests('none', sandbox, [path.join(sandbox, 'passes.test.js')], 20000), 'passed');
  assert.strictEqual(fs.readFileSync(path.join(sandbox, 'tmpdir.txt'), 'utf8'), sandbox);
  assert.strictEqual(await mutation.runTests('none', sandbox, [path.join(sandbox, 'fails.test.js')], 20000), 'failed');
  assert.strictEqual(await mutation.runTests('none', sandbox, [path.join(sandbox, 'loops.test.js')], 1500), 'timeout');
  assert.strictEqual(await processEnds(Number(fs.readFileSync(path.join(sandbox, 'pid.txt'), 'utf8'))), true);
}
test('runTests ends a looping test with all its processes and keeps temporary files in the sandbox', runningTests);

/**
 * Ask a server for a path exactly as written, without the normalisation of a URL.
 *
 * @param {string} origin - The address of the server.
 * @param {string} requestPath - The path, such as `/%2e%2e/secret.txt`.
 * @returns {Promise<{status: number, type: string, cache: string, body: string}>} The answer.
 */
function getRaw(origin, requestPath) {
  const url = new URL(origin);
  return new Promise(
    /**
     * Send the request and collect the answer.
     *
     * @param {(answer: {status: number, type: string, cache: string, body: string}) => void} resolve - Receives the answer.
     * @param {(error: Error) => void} reject - Receives the error.
     * @returns {void}
     */
    function ask(resolve, reject) {
      const request = http.get(
        { host: url.hostname, port: url.port, path: requestPath },
        /**
         * Collect the body of the answer.
         *
         * @param {http.IncomingMessage} response - The answer.
         * @returns {void}
         */
        function answered(response) {
          const chunks = [];
          response.on(
            'data',
            /**
             * Keep a chunk.
             *
             * @param {Buffer} chunk - A part of the body.
             * @returns {void}
             */
            function data(chunk) {
              chunks.push(chunk);
            }
          );
          response.on(
            'end',
            /**
             * Give the answer.
             *
             * @returns {void}
             */
            function end() {
              resolve({
                status: response.statusCode,
                type: String(response.headers['content-type']),
                cache: String(response.headers['cache-control']),
                body: Buffer.concat(chunks).toString('utf8'),
              });
            }
          );
        }
      );
      request.on('error', reject);
    }
  );
}

/**
 * The web server of the real browsers serves the files of a build directory with their content types and without
 * caching, an index.html for a folder, and nothing outside the build directory.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function staticServer() {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'secret.txt': 'outside',
    'public/index.html': '<p>Public</p>',
    'public/cat/index.html': '<p>Cat</p>',
    'public/images/logo.svg': '<svg></svg>',
    'public/media/data.bin': 'data',
  });
  const served = await realBrowsers.serveDirectory(path.join(root, 'public'));
  try {
    assert.match(served.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.deepStrictEqual(await getRaw(served.origin, '/'), {
      status: 200,
      type: 'text/html; charset=utf-8',
      cache: 'no-store',
      body: '<p>Public</p>',
    });
    assert.strictEqual((await getRaw(served.origin, '/cat/')).body, '<p>Cat</p>');
    assert.strictEqual((await getRaw(served.origin, '/images/logo.svg')).type, 'image/svg+xml');
    assert.strictEqual((await getRaw(served.origin, '/media/data.bin')).type, 'application/octet-stream');
    assert.strictEqual((await getRaw(served.origin, '/missing.html')).status, 404);
    assert.strictEqual((await getRaw(served.origin, '/cat')).status, 404);
    assert.strictEqual((await getRaw(served.origin, '/%2e%2e/secret.txt')).status, 404);
  } finally {
    served.server.close();
  }
}
test('the web server of the real browsers serves a build directory, and nothing outside it', staticServer);
