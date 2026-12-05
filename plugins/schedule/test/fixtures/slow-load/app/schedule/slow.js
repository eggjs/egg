const { setTimeout } = require('node:timers/promises');

// Simulate a schedule module that finishes loading after the other startup hooks.
module.exports = () =>
  setTimeout(100, {
    schedule: { type: 'worker', disable: true },
    task: async () => 'loaded',
  });
