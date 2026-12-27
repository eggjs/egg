'use strict';

exports.schedule = {
  type: 'worker',
  interval: 1234,
};

exports.task = async function (ctx) {
  ctx.logger.info('interval');
};
