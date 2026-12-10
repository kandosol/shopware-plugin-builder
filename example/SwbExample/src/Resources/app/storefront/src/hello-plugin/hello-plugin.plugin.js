const { PluginBaseClass } = window;

// Storefront: writes a greeting into every element with data-swb-example-hello.
export default class HelloPlugin extends PluginBaseClass {
    static options = {
        text: 'Hello from SwbExample',
    };

    init() {
        this.el.textContent = this.options.text;
    }
}
