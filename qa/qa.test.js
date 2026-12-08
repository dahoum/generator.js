'use strict';

/**
 * @file Tests for the runner qa/qa.js: the help, the arguments, the refusal of --all away from the Mac, and the
 * files of --partial. The tests never start --partial or --all, which would run these tests again.
 */

const assert = require('node:assert');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const qa = require('./qa.js');

/**
 * Run qa.js as a command.
 *
 * @param {Array<string>} commandArguments - The arguments.
 * @returns {{status: number, output: string}} The exit code and the standard output.
 */
function runQa(commandArguments) {
  const result = childProcess.spawnSync(process.execPath, [path.join(__dirname, 'qa.js')].concat(commandArguments), {
    encoding: 'utf8',
  });
  return { status: result.status, output: result.stdout };
}

/**
 * Without arguments, qa.js prints the help and passes; with arguments it does not know, it prints the help and fails.
 *
 * @returns {void}
 */
function helpAndArguments() {
  assert.deepStrictEqual(runQa([]), { status: 0, output: qa.HELP + '\n' });
  assert.deepStrictEqual(runQa(['--partal']), { status: 2, output: qa.HELP + '\n\nqa.js does not know: --partal\n' });
  assert.strictEqual(runQa(['--partial', '--all']).status, 2);
  for (const words of [
    'node qa/qa.js --partial',
    'node qa/qa.js --all',
    'before each build',
    'the build stops',
    'on the Mac only',
    'TypeScript checks the JSDoc against the code',
    'typescript@7 and @types/node@22',
    'nothing is installed in the project',
    'Safari and the real Google Chrome',
    'safaridriver --enable',
    'Node 22 or newer',
    'Output.log',
  ]) {
    assert.ok(qa.HELP.includes(words), words);
  }
}
test('qa.js prints the help without arguments, and fails after the help for arguments it does not know', helpAndArguments);

/**
 * --all refuses to run away from the Mac, and says what runs there instead.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function allOnlyOnTheMac() {
  for (const platform of ['linux', 'win32']) {
    const printed = [];
    assert.strictEqual(await qa.main(['--all'], platform, printed.push.bind(printed)), 1);
    assert.deepStrictEqual(printed, [
      'qa.js --all runs only on the Mac, with its Safari; this computer is ' + platform + '. Here: node qa/qa.js --partial',
    ]);
  }
}
test('qa.js --all runs only on the Mac', allOnlyOnTheMac);

/**
 * --partial runs every test file of qa/, this one included, and no other file.
 *
 * @returns {void}
 */
function partialFiles() {
  const files = qa.testFiles(__dirname);
  const relative = [];
  for (const file of files) {
    relative.push(path.relative(__dirname, file).split(path.sep).join('/'));
  }
  assert.ok(relative.includes('qa.test.js'));
  assert.ok(relative.includes('style.test.js'));
  assert.ok(relative.includes('tools/tools.test.js'));
  assert.ok(relative.includes('unit/encrypted-site.test.js'));
  assert.ok(relative.includes('unit/encryption.test.js'));
  for (const file of relative) {
    assert.match(file, /\.test\.js$/);
  }
  assert.deepStrictEqual(relative.slice().sort(), relative);

  const root = path.join(__dirname, 'unit');
  const unitFiles = [];
  for (const name of fs.readdirSync(root).sort()) {
    if (name.endsWith('.test.js')) {
      unitFiles.push(path.join(root, name));
    }
  }
  assert.deepStrictEqual(qa.testFiles(root), unitFiles);
}
test('qa.js --partial runs every test file of qa/', partialFiles);

/**
 * The durations of the report, and the TypeScript check through npx with the settings of qa/tsconfig.json.
 *
 * @returns {void}
 */
function durationsAndTypeScript() {
  assert.strictEqual(qa.duration(4940), '4.9 s');
  assert.strictEqual(qa.duration(59940), '59.9 s');
  assert.strictEqual(qa.duration(61000), '1 min 1 s');
  assert.strictEqual(qa.duration(14 * 60000 + 5400), '14 min 5 s');

  assert.deepStrictEqual(qa.TYPESCRIPT.slice(0, 5), ['--yes', '--package', 'typescript@7', '--package', '@types/node@22']);
  assert.ok(qa.TYPESCRIPT[6].startsWith('tsc --project qa/tsconfig.json '));
  const settings = JSON.parse(fs.readFileSync(path.join(__dirname, 'tsconfig.json'), 'utf8'));
  assert.deepStrictEqual(settings.files, ['../generator.js']);
  assert.deepStrictEqual(settings.include, ['**/*.js']);
  assert.strictEqual(settings.compilerOptions.checkJs, true);
  assert.strictEqual(settings.compilerOptions.noEmit, true);
}
test('qa.js reports durations, and runs TypeScript with qa/tsconfig.json', durationsAndTypeScript);

/**
 * A command run for --all shows its output and appends it to the log, both streams, and gives its exit code;
 * a command that cannot be started gives 1 and says so in the log.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function loggedCommand() {
  const directory = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'qa-log-'));
  const logFile = path.join(directory, 'Output.log');
  fs.writeFileSync(logFile, 'first\n');
  const shown = { stdout: '', stderr: '' };
  /**
   * Keep what the command writes on its standard output.
   *
   * @param {string} text - The text.
   * @returns {void}
   */
  function writeOut(text) {
    shown.stdout += text;
  }
  /**
   * Keep what the command writes on its standard error.
   *
   * @param {string} text - The text.
   * @returns {void}
   */
  function writeError(text) {
    shown.stderr += text;
  }
  const terminal = { stdout: { write: writeOut }, stderr: { write: writeError } };
  const code = await qa.runLogged(
    process.execPath,
    ['-e', 'process.stdout.write("out\\n"); process.stderr.write("error\\n"); process.exit(3)'],
    logFile,
    terminal
  );
  assert.strictEqual(code, 3);
  assert.deepStrictEqual(shown, { stdout: 'out\n', stderr: 'error\n' });
  const logged = fs.readFileSync(logFile, 'utf8');
  assert.ok(logged.startsWith('first\n'), logged);
  assert.ok(logged.includes('out\n'), logged);
  assert.ok(logged.includes('error\n'), logged);
  assert.strictEqual(await qa.runLogged(process.execPath, ['-e', 'process.exit(0)'], logFile, terminal), 0);
  assert.strictEqual(await qa.runLogged(process.execPath, ['-e', 'process.kill(process.pid, "SIGTERM")'], logFile, terminal), 1);
  assert.strictEqual(await qa.runLogged(path.join(directory, 'no-such-program'), [], logFile, terminal), 1);
  assert.ok(fs.readFileSync(logFile, 'utf8').includes('could not be started'));
  const printed = [];
  const print = qa.loggedPrint(printed.push.bind(printed), logFile);
  print('a line');
  assert.deepStrictEqual(printed, ['a line']);
  assert.ok(fs.readFileSync(logFile, 'utf8').endsWith('a line\n'));
  fs.rmSync(directory, { recursive: true, force: true });
}
test('qa.js --all shows the output of each check and writes it to Output.log', loggedCommand);
