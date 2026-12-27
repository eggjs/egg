const Subscription = require('egg').Subscription;

class Interval extends Subscription {
  static get schedule() {
    return {
      type: 'worker',
      cron: '* * * * * *',
    };
  }

  async subscribe() {
    this.ctx.logger.info('cron');
  }
}

module.exports = Interval;
