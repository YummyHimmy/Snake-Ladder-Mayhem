<?php
// Place next to index.html. Adjust this path to match your host's folder layout.
require_once __DIR__ . '/../../core/game_db_connect.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');

function out($data, $code = 200) { http_response_code($code); echo json_encode($data); exit; }

$in = json_decode(file_get_contents('php://input'), true);
if (!is_array($in)) out(['error' => 'bad request'], 400);

$action = $in['action'] ?? '';
$room   = $in['room'] ?? '';
$now    = time();
$ROOM_TTL = 30;   // a room whose host hasn't polled for 30s counts as gone

if (!is_string($room) || !preg_match('/^[A-Z0-9]{4,8}$/', $room)) out(['error' => 'bad room'], 400);

// Occasional cleanup (not on every request, to save DB work)
if (mt_rand(1, 10) === 1) {
    GameDB::query("DELETE FROM `5025241039_snm_msgs` WHERE created_at < ?", [$now - 60]);
    GameDB::query("DELETE FROM `5025241039_snm_rooms` WHERE updated_at < ?", [$now - 120]);
}

$row   = GameDB::fetch("SELECT host_token, updated_at FROM `5025241039_snm_rooms` WHERE code = ?", [$room]);
$alive = $row ? ((int)$row['updated_at'] >= $now - $ROOM_TTL) : false;

function is_host($row, $in) {
    $t = $in['token'] ?? '';
    return $row && is_string($t) && hash_equals((string)$row['host_token'], $t);
}
function valid_id($s) { return is_string($s) && preg_match('/^[a-f0-9]{16}$/', $s); }

// ---- create: host opens a room -------------------------------------------------
if ($action === 'create') {
    $token = $in['token'] ?? '';
    if (!is_string($token) || !preg_match('/^[a-f0-9]{32}$/', $token)) out(['error' => 'bad token'], 400);
    if ($row && $alive) out(['error' => 'code taken'], 409);
    if ($row) {
        GameDB::query("DELETE FROM `5025241039_snm_rooms` WHERE code = ?", [$room]);
        GameDB::query("DELETE FROM `5025241039_snm_msgs` WHERE room = ?", [$room]);
    }
    GameDB::query("INSERT INTO `5025241039_snm_rooms` (code, host_token, updated_at) VALUES (?,?,?)", [$room, $token, $now]);
    out(['ok' => true]);
}

// ---- join: does this room exist and is its host alive? --------------------------
if ($action === 'join') {
    if (!$alive) out(['error' => 'not found'], 404);
    out(['ok' => true]);
}

// ---- send ------------------------------------------------------------------------
if ($action === 'send') {
    if (isset($in['msgs'])) {                       // host -> clients (needs host token)
        if (!is_host($row, $in)) out(['error' => 'forbidden'], $row ? 403 : 404);
        $msgs = $in['msgs'];
        if (!is_array($msgs) || count($msgs) > 10) out(['error' => 'bad batch'], 400);
        foreach ($msgs as $m) {
            $to   = is_array($m) ? ($m['to'] ?? '') : '';
            $body = is_array($m) ? ($m['body'] ?? '') : '';
            if (!valid_id($to) || !is_string($body) || strlen($body) > 16000) continue;
            GameDB::query(
                "INSERT INTO `5025241039_snm_msgs` (room, to_id, from_id, body, created_at) VALUES (?,?,?,?,?)",
                [$room, $to, 'host', $body, $now]
            );
        }
        out(['ok' => true]);
    }
    // client -> host
    $from = $in['from'] ?? '';
    $body = $in['body'] ?? '';
    if (!valid_id($from) || !is_string($body) || strlen($body) > 2000) out(['error' => 'bad message'], 400);
    if (!$alive) out(['error' => 'not found'], 404);
    GameDB::query(
        "INSERT INTO `5025241039_snm_msgs` (room, to_id, from_id, body, created_at) VALUES (?,?,?,?,?)",
        [$room, 'host', $from, $body, $now]
    );
    out(['ok' => true]);
}

// ---- poll ------------------------------------------------------------------------
if ($action === 'poll') {
    $as    = $in['as'] ?? '';
    $since = max(0, (int)($in['since'] ?? 0));
    if ($as === 'host') {
        if (!is_host($row, $in)) out(['error' => 'forbidden'], $row ? 403 : 404);
        if ((int)$row['updated_at'] < $now - 2) {   // the host's polling doubles as its heartbeat
            GameDB::query("UPDATE `5025241039_snm_rooms` SET updated_at = ? WHERE code = ?", [$now, $room]);
        }
        $alive = true;
    } elseif (!valid_id($as)) {
        out(['error' => 'bad id'], 400);
    }
    if (!$row) out(['alive' => false, 'msgs' => []]);
    $msgs = GameDB::fetchAll(
        "SELECT id, from_id, body FROM `5025241039_snm_msgs` WHERE room = ? AND to_id = ? AND id > ? ORDER BY id ASC LIMIT 50",
        [$room, $as, $since]
    );
    out(['alive' => $alive, 'msgs' => $msgs ?: []]);
}

// ---- close: host ends the room ---------------------------------------------------
if ($action === 'close') {
    if (is_host($row, $in)) {
        GameDB::query("DELETE FROM `5025241039_snm_rooms` WHERE code = ?", [$room]);
        GameDB::query("DELETE FROM `5025241039_snm_msgs` WHERE room = ?", [$room]);
    }
    out(['ok' => true]);
}

out(['error' => 'unknown action'], 400);
