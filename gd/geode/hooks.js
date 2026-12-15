const unsupported = new Set([
  "scene", "onEnterTransitionDidFinish", "onExit", "postUpdate", "checkForEnd",
  "updateVerifyDamage", "updateAttemptTime", "updateVisibility", "opacityForObject", "updateColor",
  "activatePlatformerEndTrigger", "toggleGlitter", "destroyPlayer", "shouldDrawDebugHitboxes", "shouldDrawHitboxTrail",
  "shouldRecordHitboxTrail", "getHitboxTrailMax", "toggleGroundVisibility", "toggleMGVisibility", "toggleHideAttempts",
  "timeForPos", "posForTime", "resetSPTriggered", "updateTimeWarp", "playGravityEffect",
  "manualUpdateObjectColors", "checkpointActivated", "flipArt", "updateTimeLabel", "toggleProgressbar",
  "toggleInfoLabel", "removeAllCheckpoints", "toggleMusicInPractice", "processCheckpoints", "resetLevel",
  "currencyWillExit", "circleWaveWillBeRemoved", "dialogClosed", "addLiveStartPosObject", "addObject",
  "applyCustomEnterEffect", "applyEnterEffect", "commitJumps", "createCheckpoint", "createObjectsFromSetupFinished",
  "delayedResetLevel", "dtBumpCell", "dtCellKnown", "dtCommitPlaytime", "dtDeathIsBarren",
  "dtFlushCells", "dtLiveMarkersChanged", "dtLoadCells", "dtLocalCellTriples", "dtMarkerVisibleRect",
  "dtRebuildLiveMarkers", "dtUpdateLiveMarkers", "fullReset", "getCurrentPercent", "gravityEffectFinished",
  "isJumpHeldForPlayer", "levelComplete", "loadDefaultColors", "loadFromCheckpoint", "loadPersistentCheckpoint",
  "markCheckpoint", "onQuit", "optimizeColorGroups", "optimizeOpacityGroups", "pauseGame",
  "playEndAnimationToPos", "playPlatformerEndAnimationToPos", "playPracticeMusic", "prepareCreateObjectsFromSetup", "prepareMusic",
  "processCreateObjectsFromSetup", "processLoadedMoveActions", "releaseAllPlayerButtons", "removeAllObjects", "removeCheckpoint",
  "resetLevelFromStart", "resume", "resumeAndRestart", "saveActiveSaveObjects", "saveDynamicSaveObjects",
  "savePersistentCheckpoint", "scanDynamicSaveObjects", "screenFlipObject", "setLastSavedCheckpoint", "setupHasCompleted",
  "showCompleteEffect", "showCompleteText", "showEndLayer", "showHint", "showRetryLayer",
  "showTwoPlayerGuide", "spawnCircle", "spawnFirework", "startGame", "startGameDelayed",
  "startMusic", "storeCheckpoint", "toggleDebugDraw", "togglePracticeMode", "tryShowDeathMarkers",
  "updateAttempts", "updateDebugDrawSettings", "updateGameSettings", "updateInfoLabel", "updateInvisibleBlock",
  "updateProgressbar", "updateTestModeLabel", "writePersistentSave", "keyBackClicked", "keyDown",
  "showLayer", "coinEnterFinished", "coinEnterFinishedO", "currencyEnterFinished", "diamondEnterFinished",
  "getCoinString", "getEndText", "goEdit", "onDeathTracker", "onEdit",
  "onHideLayer", "onLevelLeaderboard", "onMenu", "onReplay", "onRestartCheckpoint",
  "playCoinEffect", "playCurrencyEffect", "playDiamondEffect", "playEndEffect", "playStarEffect",
  "starEnterFinished", "tryShowBanner"
]);

export function checkhooks(code) {
  const plain = code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, " ");
  const definitions = plain.matchAll(/\b(\w+)\s*\([^;{}]*\)\s*(?:const\s*)?(?:override\s*)?\{/g);
  for (const [, name] of definitions) {
    if (unsupported.has(name)) throw new Error("the browser bindings lack the " + name + " hook.");
  }
  if (/\bonModify\s*\(|\bGEODE_(?:IS|IF|PLATFORM)_|\b(?:__APPLE__|_WIN32|__ANDROID__)\b/.test(plain)) {
    throw new Error("this source needs native hook configuration or platform-specific code.");
  }
}
