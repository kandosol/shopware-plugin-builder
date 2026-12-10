import HelloPlugin from './hello-plugin/hello-plugin.plugin';

window.PluginManager.register('SwbExampleHello', HelloPlugin, '[data-swb-example-hello]');
