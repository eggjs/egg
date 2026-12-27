exports.schedule = {
  type: 'worker',
  interval: '1s',
};

exports.task = async (ctx) => {
  ctx.app.logger.info('interval');
};
