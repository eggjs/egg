'use strict';

exports.schedule = {
  type: 'worker',
  cron: '* * * * * *',
  // Already over when the schedule starts, so it stops without a run.
  cronOptions: { endDate: Date.now() },
};

exports.task = async function (ctx) {
  ctx.logger.info('cron-ended');
};
