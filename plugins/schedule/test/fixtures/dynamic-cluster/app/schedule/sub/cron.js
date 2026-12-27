'use strict';

module.exports = function () {
  exports.schedule = {
    type: 'worker',
    cron: '* * * * * *',
  };

  exports.task = async function (ctx) {
    ctx.logger.info('cron');
  };

  return exports;
};
