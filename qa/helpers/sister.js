'use strict';

/**
 * The folder the tests and the QA tools of generator.js work in: generator.js-qa, the sister folder beside the
 * repository, never the temporary folder of the system. A run of the mutation check gives each mutant a folder of its
 * own inside it, through the environment variable GENERATOR_QA_FOLDER. Every folder is removed by the list of what is
 * in it: each file deleted one by one, then each folder once it is empty; nothing is deleted with what is in it.
 */

const fs = require('fs');
const path = require('path');

/**
 * The sister folder of the repository.
 * @type {string}
 */
const SISTER_FOLDER = path.join(__dirname, '..', '..', '..', 'generator.js-qa');

/**
 * The folder the tests work in: the one GENERATOR_QA_FOLDER names, or else the sister folder of the repository, made
 * when it is missing.
 *
 * @returns {string} Its path.
 */
function qaFolder() {
  let folder = SISTER_FOLDER;
  if (process.env.GENERATOR_QA_FOLDER) {
    folder = process.env.GENERATOR_QA_FOLDER;
  }
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

/**
 * Make a new, empty folder in the folder the tests work in.
 *
 * @param {string} prefix - The start of its name, such as `generator-qa-`.
 * @returns {string} Its path.
 */
function newFolder(prefix) {
  return fs.mkdtempSync(path.join(qaFolder(), prefix));
}

/**
 * Remove a folder by the list of what is in it: every file deleted one by one, then every folder in it in the same
 * way, then the folder itself, once it is empty. A link is deleted as a file and never followed. A folder that is not
 * there is left alone.
 *
 * @param {string} folder - The folder.
 * @returns {void}
 */
function removeByList(folder) {
  if (!fs.existsSync(folder)) {
    return;
  }
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const entryPath = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      removeByList(entryPath);
    } else {
      fs.unlinkSync(entryPath);
    }
  }
  fs.rmdirSync(folder);
}

module.exports = {
  SISTER_FOLDER: SISTER_FOLDER,
  qaFolder: qaFolder,
  newFolder: newFolder,
  removeByList: removeByList,
};
