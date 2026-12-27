'use strict';

exports.schedule = {
  type: 'worker',
  cron: '* * * * * *',
};

exports.task = async function (ctx) {
  ctx.logger.info(`method: ${ctx.method}, path: ${ctx.path}, query: ${JSON.stringify(ctx.query)}`);
  const msg = await ctx.service.user.hello('busi');
  ctx.logger.info(msg);
};
