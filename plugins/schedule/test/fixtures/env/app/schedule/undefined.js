'use strict';

exports.schedule = {
  type: 'worker',
  interval: 1000,
};

exports.task = async function (ctx) {
  ctx.logger.info('env undefined');
};
