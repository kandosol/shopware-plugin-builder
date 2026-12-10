// A CommonJS module on purpose: webpack cannot concatenate it, so it gets a module id
// derived from its path. test/e2e.sh uses this to check that ids match plain shopware-cli.
module.exports = function formatGreeting(text) {
    return `${text}!`;
};
