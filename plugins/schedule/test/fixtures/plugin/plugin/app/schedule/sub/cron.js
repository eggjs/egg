'use strict';

exports.schedule = {
  type: 'worker',
  cron: '* * * * * *',
};

exports.task = async function (ctx) {
  ctx.logger.info('cron');
};
