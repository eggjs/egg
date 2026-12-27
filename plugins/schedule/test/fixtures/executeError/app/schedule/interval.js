exports.schedule = {
  type: 'worker',
  interval: 1000,
};

exports.task = async function () {
  throw new Error('interval error');
};
