const Subscription = require('egg').Subscription;

class Interval extends Subscription {
  static get schedule() {
    return {
      type: 'worker',
      interval: 1000,
    };
  }

  async subscribe() {
    this.app.logger.info('interval');
  }
}

module.exports = Interval;
