// Administration: prints a line in the browser console when the admin loads.
// Change the text, rebuild, and the new text shows up after assets:install.
const message = 'SwbExample admin script loaded';

Shopware.Application.addInitializer('swb-example', () => {
    console.info(message);
});
