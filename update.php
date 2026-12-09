<?php
/*
 * update.php — télécharge le GTFS officiel Yélo et régénère data/horaires.json.
 *
 * Utilisation :
 *   - depuis l'appli : bouton « Mettre à jour depuis le serveur » (ou automatique quand les données expirent)
 *   - en tâche planifiée (cron OVH ou NAS) :  php update.php
 *   - avec un fichier déjà téléchargé :       php update.php /chemin/vers/gtfs.zip
 *
 * Nécessite PHP 7.4+ avec les extensions zip et (curl ou allow_url_fopen).
 */

// ---------- Configuration ----------
const GTFS_URL = 'https://www.pigma.org/public/opendata/nouvelle_aquitaine_mobilites/publication/ca_la_rochelle-aggregated-gtfs.zip';
const SOURCE_PAGE = 'https://transport.data.gouv.fr/datasets/arrets-horaires-et-parcours-theoriques-des-reseaux-naq-lro-nva-m-1';
const ORIGIN_PATTERN = '/sim(one?)?\s*veil/i';
const DEST_PATTERN = '/^gare la rochelle\s*-\s*jean moulin$/i';
const LINES = ['5', '19'];
const MIN_INTERVAL = 3600; // pas plus d'une mise à jour web par heure
// -----------------------------------

$isCli = PHP_SAPI === 'cli';
$dataFile = __DIR__ . '/data/horaires.json';

function reply($ok, $message, $extra = []) {
    global $isCli;
    if ($isCli) {
        fwrite($ok ? STDOUT : STDERR, $message . PHP_EOL);
        exit($ok ? 0 : 1);
    }
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode(array_merge(['ok' => $ok, 'message' => $message], $extra), JSON_UNESCAPED_UNICODE);
    exit;
}

function csv_rows($text, $cb) {
    $text = preg_replace('/^\xEF\xBB\xBF/', '', $text);
    $lines = preg_split('/\r?\n/', $text);
    $header = array_map('trim', str_getcsv(array_shift($lines)));
    $idx = array_flip($header);
    foreach ($lines as $line) {
        if ($line === '') continue;
        $cb(str_getcsv($line), $idx);
    }
}
function csv_assoc($text) {
    $out = [];
    csv_rows($text, function ($v, $idx) use (&$out) {
        $o = [];
        foreach ($idx as $k => $i) $o[$k] = $v[$i] ?? '';
        $out[] = $o;
    });
    return $out;
}
function to_sec($t) { $p = array_map('intval', explode(':', $t)); return $p[0] * 3600 + ($p[1] ?? 0) * 60 + ($p[2] ?? 0); }

function extract_gtfs($zipPath) {
    $zip = new ZipArchive();
    if ($zip->open($zipPath) !== true) throw new Exception("Le fichier téléchargé n'est pas un zip valide.");
    $files = [];
    for ($i = 0; $i < $zip->numFiles; $i++) {
        $name = basename($zip->getNameIndex($i));
        if (in_array($name, ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt', 'calendar_dates.txt', 'feed_info.txt'])) {
            $files[$name] = $zip->getFromIndex($i);
        }
    }
    $zip->close();
    foreach (['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt'] as $f) {
        if (!isset($files[$f])) throw new Exception("Fichier manquant dans le GTFS : $f");
    }

    $stops = csv_assoc($files['stops.txt']);
    $parent = [];
    foreach ($stops as $s) $parent[$s['stop_id']] = ($s['parent_station'] ?? '') !== '' ? $s['parent_station'] : $s['stop_id'];
    $originIds = []; $destIds = []; $originName = null; $destName = null;
    foreach ($stops as $s) {
        $name = trim($s['stop_name']);
        if (preg_match(ORIGIN_PATTERN, $name)) { $originIds[$parent[$s['stop_id']]] = true; $originName = $originName ?? $name; }
        if (preg_match(DEST_PATTERN, $name)) { $destIds[$parent[$s['stop_id']]] = true; $destName = $destName ?? $name; }
    }
    if (!$originIds) throw new Exception('Arrêt de départ introuvable dans le GTFS (Simone Veil).');
    if (!$destIds) throw new Exception("Arrêt d'arrivée introuvable dans le GTFS (Gare La Rochelle - Jean Moulin).");

    $routeLine = [];
    foreach (csv_assoc($files['routes.txt']) as $r) $routeLine[$r['route_id']] = trim($r['route_short_name']);
    $tripInfo = [];
    foreach (csv_assoc($files['trips.txt']) as $t) {
        $line = $routeLine[$t['route_id']] ?? null;
        if (in_array($line, LINES, true)) $tripInfo[$t['trip_id']] = ['line' => $line, 'service' => $t['service_id'], 'headsign' => $t['trip_headsign'] ?? ''];
    }

    $seen = [];
    csv_rows($files['stop_times.txt'], function ($v, $idx) use (&$seen, $tripInfo, $parent, $originIds, $destIds) {
        $tid = $v[$idx['trip_id']];
        if (!isset($tripInfo[$tid])) return;
        $sid = $v[$idx['stop_id']];
        $p = $parent[$sid] ?? $sid;
        $isO = isset($originIds[$p]); $isD = isset($destIds[$p]);
        if (!$isO && !$isD) return;
        $seq = (int)$v[$idx['stop_sequence']];
        $dep = $v[$idx['departure_time']] ?: $v[$idx['arrival_time']];
        $arr = $v[$idx['arrival_time']] ?: $v[$idx['departure_time']];
        if ($isO && (!isset($seen[$tid]['o']) || $seq < $seen[$tid]['o'][0])) $seen[$tid]['o'] = [$seq, trim($dep)];
        if ($isD && (!isset($seen[$tid]['d']) || $seq > $seen[$tid]['d'][0])) $seen[$tid]['d'] = [$seq, trim($arr)];
    });

    $trips = []; $used = [];
    foreach ($seen as $tid => $r) {
        if (isset($r['o'], $r['d']) && $r['o'][0] < $r['d'][0]) {
            $ti = $tripInfo[$tid];
            $trips[] = ['line' => $ti['line'], 'dep' => $r['o'][1], 'arr' => $r['d'][1], 'service' => $ti['service'], 'headsign' => $ti['headsign']];
            $used[$ti['service']] = true;
        }
    }
    if (!$trips) throw new Exception('Aucun passage des lignes ' . implode(' / ', LINES) . ' trouvé entre les deux arrêts.');
    usort($trips, function ($a, $b) { return (to_sec($a['dep']) - to_sec($b['dep'])) ?: strcmp($a['line'], $b['line']); });

    $services = [];
    foreach (array_keys($used) as $s) $services[$s] = ['start' => null, 'end' => null, 'days' => '0000000', 'add' => [], 'rem' => []];
    $feedStart = null; $feedEnd = null;
    $bump = function ($d) use (&$feedStart, &$feedEnd) {
        if (!$d) return;
        if ($feedStart === null || $d < $feedStart) $feedStart = $d;
        if ($feedEnd === null || $d > $feedEnd) $feedEnd = $d;
    };
    if (isset($files['calendar.txt'])) {
        foreach (csv_assoc($files['calendar.txt']) as $c) {
            $bump($c['start_date']); $bump($c['end_date']);
            if (!isset($services[$c['service_id']])) continue;
            $days = '';
            foreach (['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as $d) $days .= ($c[$d] === '1') ? '1' : '0';
            $services[$c['service_id']]['start'] = $c['start_date'];
            $services[$c['service_id']]['end'] = $c['end_date'];
            $services[$c['service_id']]['days'] = $days;
        }
    }
    if (isset($files['calendar_dates.txt'])) {
        foreach (csv_assoc($files['calendar_dates.txt']) as $c) {
            $bump($c['date']);
            if (!isset($services[$c['service_id']])) continue;
            $services[$c['service_id']][$c['exception_type'] === '1' ? 'add' : 'rem'][] = $c['date'];
        }
    }
    $feedVersion = null;
    if (isset($files['feed_info.txt'])) {
        $fi = csv_assoc($files['feed_info.txt'])[0] ?? [];
        if (!empty($fi['feed_start_date'])) $feedStart = $fi['feed_start_date'];
        if (!empty($fi['feed_end_date'])) $feedEnd = $fi['feed_end_date'];
        $feedVersion = $fi['feed_version'] ?? null;
    }
    return [
        'format' => 1,
        'generated_at' => gmdate('Y-m-d\TH:i:s\Z'),
        'source' => SOURCE_PAGE,
        'feed_start' => $feedStart,
        'feed_end' => $feedEnd,
        'feed_version' => $feedVersion,
        'origin' => $originName,
        'destination' => $destName,
        'lines' => LINES,
        'services' => $services,
        'trips' => $trips,
    ];
}

function download($url, $dest) {
    if (function_exists('curl_init')) {
        $fh = fopen($dest, 'wb');
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_FILE => $fh, CURLOPT_FOLLOWLOCATION => true, CURLOPT_TIMEOUT => 120, CURLOPT_FAILONERROR => true, CURLOPT_USERAGENT => 'bus-vers-la-gare/1.0']);
        $ok = curl_exec($ch);
        $err = curl_error($ch);
        curl_close($ch); fclose($fh);
        if (!$ok) throw new Exception('Téléchargement du GTFS impossible : ' . $err);
    } else {
        $data = @file_get_contents($url);
        if ($data === false) throw new Exception('Téléchargement du GTFS impossible (ni curl ni allow_url_fopen).');
        file_put_contents($dest, $data);
    }
}

// ---------- Main ----------
try {
    if (!class_exists('ZipArchive')) throw new Exception("L'extension PHP zip n'est pas activée sur ce serveur.");
    $current = is_file($dataFile) ? json_decode(file_get_contents($dataFile), true) : null;

    if (!$isCli && $current && isset($current['generated_at'])) {
        $age = time() - strtotime($current['generated_at']);
        if ($age < MIN_INTERVAL) {
            reply(true, 'Données déjà mises à jour il y a moins d\'une heure.', ['feed_end' => $current['feed_end']]);
        }
    }

    $local = $isCli && isset($argv[1]) ? $argv[1] : null;
    $tmp = null;
    if ($local) {
        $zipPath = $local;
    } else {
        $tmp = tempnam(sys_get_temp_dir(), 'gtfs');
        download(GTFS_URL, $tmp);
        $zipPath = $tmp;
    }
    $new = extract_gtfs($zipPath);
    if ($tmp) @unlink($tmp);

    if (!is_dir(dirname($dataFile))) mkdir(dirname($dataFile), 0755, true);
    $json = json_encode($new, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
    $tmpOut = $dataFile . '.tmp';
    if (file_put_contents($tmpOut, $json) === false || !rename($tmpOut, $dataFile)) {
        throw new Exception("Impossible d'écrire data/horaires.json (droits d'écriture ?).");
    }
    $end = DateTime::createFromFormat('Ymd', $new['feed_end']);
    reply(true, sprintf('Horaires mis à jour : %d passages, valables jusqu\'au %s.', count($new['trips']), $end ? $end->format('d/m/Y') : '?'), ['feed_end' => $new['feed_end']]);
} catch (Throwable $e) {
    reply(false, $e->getMessage());
}
