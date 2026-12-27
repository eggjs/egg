'use strict';

exports.schedule = {
  type: 'worker',
  cron: '* * * * * *',
  cronOptions: {
    // The agent loads this file before the app worker starts, so leave time for a slow start.
    endDate: Date.now() + 60000,
  },
};

exports.task = async function (ctx) {
  ctx.logger.info('cron-options');
};
