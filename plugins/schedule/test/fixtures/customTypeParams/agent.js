'use strict';

module.exports = function (agent) {
  class ClusterStrategy extends agent.ScheduleStrategy {
    start() {
      setTimeout(() => {
        this.sendOne({ foo: 'worker' });
      }, this.schedule.delay);
    }
  }
  agent.schedule.use('cluster', ClusterStrategy);

  class ClusterAllStrategy extends agent.ScheduleStrategy {
    start() {
      setTimeout(() => {
        this.sendAll({ foo: 'all' });
      }, this.schedule.delay);
    }
  }
  agent.schedule.use('cluster-all', ClusterAllStrategy);
};
