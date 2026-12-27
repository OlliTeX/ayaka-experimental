const services = require('./services')

console.log('#!/bin/bash')
console.log('set -ex')

switch (process.argv.pop()) {
  case 'install':
    console.log('yarn workspaces focus --all --production')
    break
  case 'compile':
    for (const service of services) {
      console.log('pushd', `services/${service.name}`)
      switch (service.name) {
        case 'web':
          // Avoid downloading of cypress
          console.log('export CYPRESS_INSTALL_BINARY=0')

          // install webpack and frontend dependencies
          console.log('yarn install || yarn install || yarn install')
          // After install exists, every subsequent node process (pug
          // precompile, i18next scanner, webpack) must run under PnP or it
          // cannot resolve workspace packages (@overleaf/editor-core etc.)
          // under nodeLinker=pnp.
          console.log(
            'export NODE_OPTIONS="--require /overleaf/.pnp.cjs --import /overleaf/.pnp.register.mjs --disable-warning=DEP0040"'
          )
          // precompile pug AFTER install: running it in the background raced
          // the install and failed with ERR_MODULE_NOT_FOUND (no .pnp.cjs yet)
          console.log('yarn run precompile-pug')
          // list the translation keys the frontend uses, webpack bundles only those
          console.log('yarn run extract-translations')
          // run webpack
          console.log('yarn run webpack:production')
          // fetch Pyodide wheel bundle (numpy/matplotlib/etc.) for the python-runner module
          console.log('yarn run pyodide:fetch')
          // uninstall webpack and frontend dependencies
          console.log('yarn workspaces focus --all --production')
          break
        default:
          console.log(`echo ${service.name} does not require a compilation`)
      }
      console.log('popd')
    }
    break
  default:
    console.error('unknown command')
    console.log('exit 101')
    process.exit(101)
}
