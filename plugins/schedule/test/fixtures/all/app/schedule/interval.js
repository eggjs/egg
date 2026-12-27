'use strict';

exports.schedule = {
  type: 'all',
  interval: 1000,
};

exports.task = async function (ctx) {
  ctx.logger.info('interval');
};
