module.exports = class Boot {
  constructor(agent) {
    class ClusterStrategy extends agent.ScheduleStrategy {
      start() {
        setTimeout(() => {
          this.sendOne();
        }, this.schedule.delay);
      }
    }
    agent.schedule.use('cluster', ClusterStrategy);
  }
};
