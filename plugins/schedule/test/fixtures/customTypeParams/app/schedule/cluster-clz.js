'use strict';

const Subscription = require('egg').Subscription;

class Interval extends Subscription {
  static get schedule() {
    return {
      type: 'cluster',
      delay: 1000,
    };
  }

  async subscribe(data) {
    this.ctx.logger.info('cluster_log_clz', data);
  }
}

module.exports = Interval;
