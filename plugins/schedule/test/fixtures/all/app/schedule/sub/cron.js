'use strict';

exports.schedule = {
  type: 'all',
  cron: '* * * * * *',
};

exports.task = async function (ctx) {
  ctx.logger.info('cron');
};
