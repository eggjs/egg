'use strict';

exports.schedule = {
  type: 'cluster-all',
  delay: 1000,
};

exports.task = async function (ctx, data) {
  ctx.logger.info('cluster_all_log', data);
};
