# create-egg

[![NPM version][npm-image]][npm-url]
[![NPM download][download-image]][download-url]

[npm-image]: https://img.shields.io/npm/v/create-egg.svg?style=flat-square
[npm-url]: https://npmjs.org/package/create-egg
[download-image]: https://img.shields.io/npm/dm/create-egg.svg?style=flat-square
[download-url]: https://npmjs.org/package/create-egg

> Fork and refactor from [create-vite](https://github.com/vitejs/vite/tree/main/packages/create-vite)

## Scaffolding Your First Egg.js Project

> **Compatibility Note:**
> Egg.js requires [Node.js](https://nodejs.org/) >=22.18.0. Use the latest patch of a supported LTS release for production. However, some templates require a higher Node.js version to work, please upgrade if your package manager warns about it.

With NPM:

```bash
npm create egg@latest
```

With Yarn:

```bash
yarn create egg
```

With utoo:

```bash
ut create egg
```

Then follow the prompts!

If you choose to initialize Git and see `Failed to initialize git repository`, the project files are still ready to use. On Windows, this can happen when the path to the Git executable contains `%` or `^`. Check that Git is available on your `PATH`, then run `git init` in the generated project directory.

You can also directly specify the project name and the template you want to use via additional command line options. For example, to scaffold a Egg.js + TypeScript project, run:

```bash
# npm 7+
npm create egg@latest my-egg-app -- --template tegg

# yarn
yarn create egg my-egg-app --template tegg

# utoo
ut create egg my-egg-app --template tegg
```

Currently supported template presets include:

- `tegg`
- `simple-ts`
- `egg3-tegg`
- `egg3-simple-ts`
- `egg3-simple-js`

You can use `.` for the project name to scaffold in the current directory.

### Linting Egg 3 projects

After installing dependencies, run `npm run lint` in the generated project. Both `egg3-simple-js` and `egg3-simple-ts` use Oxlint and fail on warnings. The TypeScript template also enables type-aware linting and excludes `*.d.ts` files in `.oxlintrc.json`.

## Community Templates

Check out Awesome Egg.js for [community maintained templates](https://github.com/eggjs/awesome-egg#boilerplates) that include other tools or target different frameworks. You can use a tool like [degit](https://github.com/Rich-Harris/degit) to scaffold your project with one of the templates.

```bash
npx degit user/project my-project
cd my-project

npm install
npm run dev
```

If the project uses `main` as the default branch, suffix the project repo with `#main`

```bash
npx degit user/project#main my-project
```

[MIT](LICENSE)
