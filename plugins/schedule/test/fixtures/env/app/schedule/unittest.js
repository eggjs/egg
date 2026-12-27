'use strict';

exports.schedule = {
  type: 'worker',
  interval: 1000,
  env: ['unittest'],
};

exports.task = async function (ctx) {
  ctx.logger.info('env unittest');
};
