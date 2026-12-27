'use strict';

exports.schedule = {
  type: 'worker',
  cron: '*/2 * * * * *',
};

exports.task = async function (ctx) {
  ctx.logger.info('cron');
};
