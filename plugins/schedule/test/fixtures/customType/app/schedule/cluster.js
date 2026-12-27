'use strict';

exports.schedule = {
  type: 'cluster',
  delay: 1000,
};

exports.task = async function (ctx) {
  ctx.logger.info('cluster_log');
};
