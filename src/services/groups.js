const groups = require('../data/groups');

// Lists every study group with its course, whether it is private, and its number of approved members.
async function listGroups(pool) {
  return groups.listGroupsWithCounts(pool);
}

module.exports = { listGroups };
