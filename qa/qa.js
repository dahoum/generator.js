'use strict';

/**
 * @file The runner of the quality checks of generator.js, in three ways:
 *
 *   node qa/qa.js             the help: what the other two run, where, and how long they take
 *   node qa/qa.js --partial   the fast checks, in seconds, on any computer; before each build of a site
 *   node qa/qa.js --all       every check, on the Mac only, with the real Safari and Google Chrome
 *
 * The exit code is 0 when every check passes, 1 when one fails, and 2 for
 * arguments it does not know, after the help: a mistyped build command stops
 * the build.
 */

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/**
 * The root of generator.js: the repository, or node_modules/generator.js in a site.
 * @type {string}
 */
const ROOT = path.join(__dirname, '..');

/**
 * The log of --all, in qa/ of generator.js itself: everything --all prints, and the output of
 * every check it runs, for the owner to upload when a check fails. The tests work in the
 * sister folder and leave nothing there, so what there is to fix is read here.
 * @type {string}
 */
const OUTPUT_LOG = path.join(ROOT, 'qa', 'Output.log');

/**
 * The TypeScript check of the JSDoc against the code, as npx runs it: the
 * compiler and the types of Node land in the cache of npx, never in the
 * project; the shell of npx finds the types next to the compiler.
 * @type {Array<string>}
 */
const TYPESCRIPT = [
  '--yes',
  '--package',
  'typescript@7',
  '--package',
  '@types/node@22',
  '--call',
  'tsc --project qa/tsconfig.json --typeRoots "$(dirname "$(command -v tsc)")/../@types"',
];

/**
 * The help.
 * @type {string}
 */
const HELP = [
  'The quality checks of generator.js',
  '',
  'node qa/qa.js',
  '  This help.',
  '',
  'node qa/qa.js --partial                                                   npm test',
  '  The fast checks: about 5 seconds, on any computer with Node 18 or newer, without the',
  '  network and without a browser. The unit tests, among them the encryption round trip and',
  '  the check that no name, mail address or key of a recipient is published; the style',
  '  check of the code; the tests of the QA tools. Claude runs it in the cloud, and a site',
  '  runs it before each build: when it fails, the build stops.',
  '',
  'node qa/qa.js --all                                                       npm run qa',
  '  Every check, on the Mac only: about 10 minutes with 8 cores or more, most of it the mutation run.',
  '  It stops at the first check that fails.',
  '  It writes everything it prints to qa/Output.log, in generator.js itself: the file to upload.',
  '  1. --partial.',
  '  2. TypeScript checks the JSDoc against the code (qa/tsconfig.json): npx fetches',
  '     typescript@7 and @types/node@22 into its cache, nothing is installed in the project.',
  '     About 2 seconds; the first time, the download needs the network.',
  '  3. The coverage: 100 % of the lines, branches and functions of generator.js. About 3 seconds.',
  '  4. An encrypted example site in the real Safari and the real Google Chrome: the welcome',
  '     page, home.html with an image, a new tab, the 30 days of the key, and the public page',
  '     without a key. About 20 seconds; a window of Safari opens and closes.',
  '  5. The mutation run: every mutant of generator.js killed, about 2,400, as many at a time as',
  '     the computer has cores. About 10 minutes with 8 cores; about an hour with 2.',
  '',
  'Once on the Mac, before the first --all:',
  '  safaridriver --enable   allows Safari to be driven; asks for the password of the Mac',
  '  Google Chrome           in /Applications',
  '  Node 22 or newer        Google Chrome is driven with the WebSocket of Node 22',
].join('\n');

/**
 * A duration for the report.
 *
 * @param {number} milliseconds - The duration.
 * @returns {string} Seconds with one decimal, or minutes and seconds from one minute on.
 */
function duration(milliseconds) {
  const seconds = milliseconds / 1000;
  if (seconds < 60) {
    return seconds.toFixed(1) + ' s';
  }
  return Math.floor(seconds / 60) + ' min ' + Math.round(seconds % 60) + ' s';
}

/**
 * The test files of the checks of --partial: every `*.test.js` below a
 * directory, without a glob, which Node 18 does not have.
 *
 * @param {string} directory - The directory, such as qa/.
 * @returns {Array<string>} Absolute paths, sorted.
 */
function testFiles(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort(byName)) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      for (const file of testFiles(full)) {
        files.push(file);
      }
    } else if (entry.name.endsWith('.test.js')) {
      files.push(full);
    }
  }
  return files;
}

/**
 * Order directory entries by name.
 *
 * @param {fs.Dirent} first - One entry.
 * @param {fs.Dirent} second - Another entry.
 * @returns {number} Negative, zero or positive, as for Array#sort.
 */
function byName(first, second) {
  if (first.name < second.name) {
    return -1;
  }
  if (first.name > second.name) {
    return 1;
  }
  return 0;
}

/**
 * Run a command, with its output on the terminal.
 *
 * @param {string} command - The program.
 * @param {Array<string>} commandArguments - Its arguments.
 * @returns {number} The exit code; 1 when the command cannot be started or ends by a signal.
 */
function runCommand(command, commandArguments) {
  const result = childProcess.spawnSync(command, commandArguments, { cwd: ROOT, stdio: 'inherit' });
  if (result.status === null) {
    return 1;
  }
  return result.status;
}

/**
 * Where the output of a command is shown: the process, or a stand-in in the tests.
 * @typedef {object} Terminal
 * @property {Writer} stdout - The standard output.
 * @property {Writer} stderr - The standard error.
 */

/**
 * Something text can be written to.
 * @typedef {object} Writer
 * @property {(text: string) => void} write - Writes the text.
 */

/**
 * Run a command, with its output on the terminal and in a log file as it comes.
 *
 * @param {string} command - The program.
 * @param {Array<string>} commandArguments - Its arguments.
 * @param {string} logFile - The file the output is appended to.
 * @param {Terminal} terminal - Where the output is shown.
 * @returns {Promise<number>} The exit code; 1 when the command cannot be started or ends by a signal.
 */
function runLogged(command, commandArguments, logFile, terminal) {
  /**
   * Start the command, and resolve with its exit code when it ends.
   *
   * @param {(code: number) => void} resolve - Gives the exit code.
   * @returns {void}
   */
  function started(resolve) {
    const child = childProcess.spawn(command, commandArguments, { cwd: ROOT, stdio: ['inherit', 'pipe', 'pipe'] });
    /**
     * Show a piece of the standard output and log it.
     *
     * @param {Buffer} chunk - The piece.
     * @returns {void}
     */
    function standardOutput(chunk) {
      const text = chunk.toString('utf8');
      terminal.stdout.write(text);
      fs.appendFileSync(logFile, text);
    }
    /**
     * Show a piece of the standard error and log it.
     *
     * @param {Buffer} chunk - The piece.
     * @returns {void}
     */
    function standardError(chunk) {
      const text = chunk.toString('utf8');
      terminal.stderr.write(text);
      fs.appendFileSync(logFile, text);
    }
    /**
     * The command could not be started.
     *
     * @param {Error} error - Why.
     * @returns {void}
     */
    function failed(error) {
      const text = command + ' could not be started: ' + error.message + '\n';
      terminal.stderr.write(text);
      fs.appendFileSync(logFile, text);
      resolve(1);
    }
    /**
     * The command ended.
     *
     * @param {number|null} code - Its exit code, or null when a signal ended it.
     * @returns {void}
     */
    function closed(code) {
      if (code === null) {
        resolve(1);
      } else {
        resolve(code);
      }
    }
    child.stdout.on('data', standardOutput);
    child.stderr.on('data', standardError);
    child.on('error', failed);
    child.on('close', closed);
  }
  return new Promise(started);
}

/**
 * A print that also appends each line to a log file.
 *
 * @param {(line: string) => void} print - Writes one line.
 * @param {string} logFile - The file each line is appended to.
 * @returns {(line: string) => void} The print that logs.
 */
function loggedPrint(print, logFile) {
  /**
   * Write one line, and log it.
   *
   * @param {string} line - The line.
   * @returns {void}
   */
  function printAndLog(line) {
    print(line);
    fs.appendFileSync(logFile, line + '\n');
  }
  return printAndLog;
}

/**
 * The checks of --partial: the test files of qa/, with the short report of
 * the dot reporter, so that the log of a build stays short.
 *
 * @param {(line: string) => void} print - Writes one line.
 * @param {(command: string, commandArguments: Array<string>) => number | Promise<number>} run - Runs a command and gives its exit code.
 * @returns {Promise<number>} The exit code.
 */
async function runPartial(print, run) {
  const start = Date.now();
  const files = testFiles(__dirname);
  const code = await run(process.execPath, ['--test', '--test-reporter=dot'].concat(files));
  if (code === 0) {
    print('qa.js --partial: the tests of ' + files.length + ' files passed in ' + duration(Date.now() - start) + '.');
  } else {
    print('qa.js --partial: a test failed (exit code ' + code + ').');
  }
  return code;
}

/**
 * The browser check of --all, in the real Safari and the real Google Chrome of the Mac.
 *
 * @param {(line: string) => void} print - Writes one line.
 * @returns {Promise<number>} The exit code.
 */
async function runBrowsers(print) {
  const browsers = require('./tools/real-browsers.js');
  try {
    await browsers.checkInBrowsers(browsers.macBrowsers(), print);
    return 0;
  } catch (error) {
    print(error.message);
    return 1;
  }
}

/**
 * The checks of --all, one after the other, up to the first that fails. Only
 * on the Mac: the browser check drives the Safari of the Mac.
 *
 * @param {string} platform - The platform of the computer, as `process.platform` gives it.
 * @param {(line: string) => void} terminalPrint - Writes one line on the terminal; on the Mac each line also goes to Output.log.
 * @returns {Promise<number>} The exit code.
 */
async function runAll(platform, terminalPrint) {
  if (platform !== 'darwin') {
    terminalPrint('qa.js --all runs only on the Mac, with its Safari; this computer is ' + platform + '. Here: node qa/qa.js --partial');
    return 1;
  }
  fs.writeFileSync(OUTPUT_LOG, '');
  const print = loggedPrint(terminalPrint, OUTPUT_LOG);
  print('qa.js --all, ' + new Date().toISOString() + ', Node ' + process.version + ', log: ' + OUTPUT_LOG);
  if (typeof WebSocket !== 'function') {
    print('qa.js --all needs Node 22 or newer, whose WebSocket drives Google Chrome; this is Node ' + process.version + '.');
    return 1;
  }
  /**
   * Run a command, with its output on the terminal and in Output.log.
   *
   * @param {string} command - The program.
   * @param {Array<string>} commandArguments - Its arguments.
   * @returns {Promise<number>} The exit code.
   */
  function run(command, commandArguments) {
    return runLogged(command, commandArguments, OUTPUT_LOG, process);
  }
  /**
   * The TypeScript check.
   *
   * @returns {Promise<number>} The exit code.
   */
  function runTypeScript() {
    return run('npx', TYPESCRIPT);
  }
  /**
   * The coverage.
   *
   * @returns {Promise<number>} The exit code.
   */
  function runCoverage() {
    return run('npm', ['run', '--silent', 'coverage']);
  }
  /**
   * The mutation run.
   *
   * @returns {Promise<number>} The exit code.
   */
  function runMutation() {
    return run('npm', ['run', '--silent', 'mutation']);
  }
  /**
   * The checks of --partial.
   *
   * @returns {Promise<number>} The exit code.
   */
  function partial() {
    return runPartial(print, run);
  }
  /**
   * The browser check.
   *
   * @returns {Promise<number>} The exit code.
   */
  function browsers() {
    return runBrowsers(print);
  }
  const steps = [
    { name: '--partial', run: partial },
    { name: 'TypeScript', run: runTypeScript },
    { name: 'coverage', run: runCoverage },
    { name: 'Safari and Google Chrome', run: browsers },
    { name: 'mutation', run: runMutation },
  ];
  const start = Date.now();
  const report = [];
  for (const step of steps) {
    print('');
    print('qa.js --all: ' + step.name);
    const stepStart = Date.now();
    const code = await step.run();
    if (code !== 0) {
      print('');
      print('qa.js --all stops: ' + step.name + ' failed (exit code ' + code + ').');
      return 1;
    }
    report.push('  ' + step.name + ': passed in ' + duration(Date.now() - stepStart));
  }
  print('');
  print('qa.js --all: every check passed in ' + duration(Date.now() - start) + '.');
  print(report.join('\n'));
  return 0;
}

/**
 * The runner: the help, --partial or --all.
 *
 * @param {Array<string>} commandArguments - The arguments of the command line.
 * @param {string} platform - The platform of the computer, as `process.platform` gives it.
 * @param {(line: string) => void} print - Writes one line.
 * @returns {Promise<number>} The exit code.
 */
async function main(commandArguments, platform, print) {
  if (commandArguments.length === 1 && commandArguments[0] === '--partial') {
    return runPartial(print, runCommand);
  }
  if (commandArguments.length === 1 && commandArguments[0] === '--all') {
    return runAll(platform, print);
  }
  print(HELP);
  if (commandArguments.length === 0) {
    return 0;
  }
  print('');
  print('qa.js does not know: ' + commandArguments.join(' '));
  return 2;
}

/**
 * Write one line on the standard output.
 *
 * @param {string} line - The line.
 * @returns {void}
 */
function printLine(line) {
  process.stdout.write(line + '\n');
}

/**
 * Pass the exit code on.
 *
 * @param {number} code - The exit code.
 * @returns {void}
 */
function finish(code) {
  process.exitCode = code;
}

if (require.main === module) {
  main(process.argv.slice(2), process.platform, printLine).then(finish);
}

module.exports = {
  HELP: HELP,
  TYPESCRIPT: TYPESCRIPT,
  OUTPUT_LOG: OUTPUT_LOG,
  duration: duration,
  loggedPrint: loggedPrint,
  main: main,
  runLogged: runLogged,
  testFiles: testFiles,
};
