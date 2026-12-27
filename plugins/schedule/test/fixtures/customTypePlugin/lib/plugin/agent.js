'use strict';

module.exports = function (agent) {
  class ClusterStrategy extends agent.ScheduleStrategy {
    start() {
      setTimeout(() => {
        this.sendOne();
      }, this.schedule.delay);
    }
  }
  agent.schedule.use('cluster', ClusterStrategy);
};
