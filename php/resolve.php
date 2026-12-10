<?php
// Picks the Shopware version a plugin is built against, the same way shopware-cli does:
// the lowest stable version that satisfies the plugin's shopware/core constraint.
// Usage: php resolve.php '<constraint>' < versions.json   (JSON array of normalized versions)
// Prints the version, or exits 1 when nothing matches.
require __DIR__ . '/vendor/autoload.php';

use Composer\Semver\Semver;
use Composer\Semver\VersionParser;

$constraint = $argv[1] ?? '';
$versions = json_decode(stream_get_contents(STDIN), true);
if ($constraint === '' || !is_array($versions)) {
    fwrite(STDERR, "usage: resolve.php <constraint> < versions.json\n");
    exit(2);
}

$stable = array_values(array_filter($versions, static function ($v) {
    return is_string($v)
        && preg_match('/^\d+\.\d+\.\d+\.\d+$/', $v)
        && VersionParser::parseStability($v) === 'stable';
}));

try {
    $matching = Semver::sort(Semver::satisfiedBy($stable, $constraint));
} catch (UnexpectedValueException $e) {
    fwrite(STDERR, 'invalid constraint: ' . $e->getMessage() . "\n");
    exit(2);
}

if ($matching === []) {
    exit(1);
}
echo $matching[0], "\n";
