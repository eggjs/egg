'use strict';

exports.schedule = {
  type: 'cluster',
  delay: 1000,
};

exports.task = async function (ctx, data) {
  ctx.logger.info('cluster_log', data);
};
