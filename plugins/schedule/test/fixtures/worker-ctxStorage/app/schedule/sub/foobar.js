exports.schedule = {
  type: 'worker',
  cron: '* * * * * *',
};

exports.task = async (ctx, ...args) => {
  ctx.app.logger.info('foobar', ...args);
};
