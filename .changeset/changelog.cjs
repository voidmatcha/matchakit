// Commit ids are left out: `main` holds one squashed commit per release, so ids from `dev` lead nowhere.
module.exports = {
  getReleaseLine: async ({ summary }) =>
    "- " + summary.trim().replace(/\n/g, "\n  "),
  getDependencyReleaseLine: async (_, updated) =>
    updated
      .map(({ name, newVersion }) => `- Update ${name} to ${newVersion}`)
      .join("\n"),
};
