// The app code and the tegg loader import these files at the same time. If Vitest has not compiled
// them yet, it can evaluate a file twice, and the app code then holds a class that has no proto.
// Egg loads the config before both, so import the classes here to evaluate them only once.
import '../modules/multi-module-common/advice/BarMethodAdvice.ts';
import '../modules/multi-module-common/advice/CatchControllerAdvice.ts';
import '../modules/multi-module-common/advice/CountAdvice.ts';
import '../modules/multi-module-common/advice/FooControllerAdvice.ts';
import '../modules/multi-module-common/advice/FooMethodAdvice.ts';
import '../modules/multi-module-common/advice/MethodControllerAdvice.ts';
import '../modules/multi-module-common/advice/ResultPointcutAdvice.ts';
import '../modules/multi-module-common/advice/WrapControllerAdvice.ts';

export default () => {
  const config = {
    keys: 'test key',
    proxy: true,
    hostHeaders: 'x-forwarded-host',
    security: {
      csrf: {
        ignoreJSON: false,
      },
    },
  };
  return config;
};
