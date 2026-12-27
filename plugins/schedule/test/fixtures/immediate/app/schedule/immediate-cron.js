'use strict';

exports.schedule = {
  type: 'worker',
  immediate: true,
  cron: '* * * * * *',
};

exports.task = async function (ctx) {
  ctx.logger.info('immediate-cron');
};
