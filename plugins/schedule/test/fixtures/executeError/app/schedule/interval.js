exports.schedule = {
  type: 'worker',
  interval: 1500,
};

exports.task = async function () {
  throw new Error('interval error');
};
