'use strict';

exports.schedule = {
  type: 'undefined',
  interval: 1000,
};

exports.task = async function (ctx) {
  ctx.logger.info('interval');
};
