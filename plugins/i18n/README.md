# @eggjs/i18n

[![NPM version][npm-image]][npm-url]
[![Known Vulnerabilities][snyk-image]][snyk-url]
[![npm download][download-image]][download-url]
[![Node.js Version](https://img.shields.io/node/v/@eggjs/i18n.svg?style=flat)](https://nodejs.org/en/download/)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg?style=flat-square)](https://makeapullrequest.com)

[npm-image]: https://img.shields.io/npm/v/@eggjs/i18n.svg?style=flat-square
[npm-url]: https://npmjs.org/package/@eggjs/i18n
[snyk-image]: https://snyk.io/test/npm/@eggjs/i18n/badge.svg?style=flat-square
[snyk-url]: https://snyk.io/test/npm/@eggjs/i18n
[download-image]: https://img.shields.io/npm/dm/@eggjs/i18n.svg?style=flat-square
[download-url]: https://npmjs.org/package/@eggjs/i18n

可以为你的应用提供多语言的特性

## 功能

- 支持多种语言独立配置，统一存放在 config/locale/\*.js 下（ 兼容 `config/locales/*.js` ）；
- 提供 Middleware 为 View 提供 `\_\_`, `gettext` 函数获取多语言文案；
- 基于 URL 参数 `locale` 修改语言显示，同时会记录到 Cookie，下次请求会用 Cookie 里面的语言方案。

## 配置

egg 内置插件 `i18n` 默认开启。

你可以修改 `config/config.default.ts` 来设定 i18n 的配置项：

```ts
// config/config.default.ts
export default {
  i18n: {
    // 默认语言，默认 "en_US"
    defaultLocale: 'zh_CN',
    // URL 参数，默认 "locale"
    queryField: 'locale',
    // Cookie 记录的 key, 默认："locale"
    cookieField: 'locale',
    // Cookie 的 domain 配置，默认为空，代表当前域名有效
    cookieDomain: '',
    // Cookie 默认 `1y` 一年后过期， 如果设置为 Number，则单位为 ms
    cookieMaxAge: '1y',
  },
};
```

其实大部分时候，你只需要修改一下 `defaultLocale` 设定默认的语言。

## 编写你的 I18n 多语言文件

```ts
// config/locale/zh-CN.ts
export default {
  Email: '邮箱',
  'Welcome back, %s!': '欢迎回来，%s!',
  'Hello %s, how are you today?': '你好 %s, 今天过得咋样？',
};
```

```ts
// config/locale/en-US.ts
export default {
  Email: 'Email',
};
```

或者也可以用 JSON 格式的文件：

```json
// config/locale/zh-CN.json
{
  "email": "邮箱",
  "login": "帐号",
  "createdAt": "注册时间"
}
```

### 按页面拆分语言文件

同一种语言可以按页面拆成多个文件，和原有的 `zh-CN.json` 放在同一目录。下例使用 `config/locale/`。如果应用已使用 `config/locales/`，请把示例文件也放在该目录下。两个目录同时存在时，Egg 默认只加载应用的 `config/locale/`，原来放在 `config/locales/` 中的翻译将不会自动加载。

加载器以文件名第一个点之前的部分识别语言。页面名只方便整理文件，翻译键的前缀由文件中的对象决定。

`config/locale/zh-CN.orders.json`

```json
{
  "orders": {
    "title": "订单",
    "welcome": "你好，{name}"
  }
}
```

`config/locale/zh-CN.profile.json`

```json
{
  "profile": {
    "title": "个人资料"
  }
}
```

当请求语言为 `zh-CN` 时：

```ts
ctx.__('orders.title'); // 订单
ctx.__('profile.title'); // 个人资料
ctx.__('orders.welcome', { name: 'Ada' }); // 你好，Ada
```

其他语言沿用相同的键，例如在 `en-US.orders.json` 中定义 `orders.title`。同一语言的文件会合并，避免在多个文件中重复定义同一个完整键。

## 使用 I18n 函数获取语言文本

I18n 为你提供 `__` (Alias: `gettext`) 函数，让你可以轻松获得 locale 文件夹下面的多语言文本。

> NOTE: \_\_ 是两个下划线哦！

- `ctx.__ = function (key, value[, value2, ...])`: 类似 util.format 接口
- `ctx.__ = function (key, values)`: 支持数组下标占位符方式，如

```ts
ctx.__('{0} {0} {1} {1}', ['foo', 'bar']);
ctx.gettext('{0} {0} {1} {1}', ['foo', 'bar']);

=>
foo foo bar bar
```

### Controllers 下的使用示例

```ts
export default ctx => {
  ctx.body = {
    message: ctx.__('Welcome back, %s!', ctx.user.name)
    // 或者使用 gettext，如果觉得 __ 不好看的话
    // message: this.gettext('Welcome back, %s!', ctx.user.name)
    user: ctx.user,
  };
};
```

### HttpController 下的使用示例

```ts
import { HTTPController, HTTPMethod, HTTPMethodEnum, HTTPContext, Context } from 'egg';

@HTTPController()
export default class I18nController {
  @HTTPMethod({ method: HTTPMethodEnum.GET, path: '/i18n' })
  async getI18n(@HTTPContext() ctx: Context) {
    return { message: ctx.__('Welcome back, %s!', ctx.user.name) };
  }
}
```

### View 文件下的使用示例

```html
<li>{{ __('Email') }}: {{ user.email }}</li>
<li>{{ __('Hello %s, how are you today?', user.name) }}</li>
<li>{{ __('{0} {0} {1} {1}', ['foo', 'bar']) }}</li>
```

### 修改应用的默认语言

你可以用下面几种方式修改应用的当前语言（修改或会记录到 Cookie），下次请求直接用设定好的语言。

优先级从上到下：

- query: `/?locale=en-US`
- cookie: `locale=zh-TW`
- header: `Accept-Language: zh-CN,zh;q=0.5`

## Questions & Suggestions

Please open an issue [here](https://github.com/eggjs/egg/issues).

## License

[MIT](LICENSE)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=eggjs/egg)](https://github.com/eggjs/egg/graphs/contributors)

Made with [contributors-img](https://contrib.rocks).
