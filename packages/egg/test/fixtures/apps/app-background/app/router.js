'use strict';

module.exports = (app) => {
  app.get('/app_background', app.controller.app);
};
