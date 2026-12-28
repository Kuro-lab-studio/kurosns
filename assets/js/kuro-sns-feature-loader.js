/* KURO SNS feature loader — route-based lazy loading. Keep before core.js. */
(function () {
  "use strict";
  const importers = {
    "home": () => import("./features/home.js?v=20261226-feedvirtual3"),
    "search": () => import("./features/search.js?v=20261223-copycleanup1"),
    "posts": () => import("./features/posts.js?v=20261221-guestmode1"),
    "community": () => import("./features/community.js?v=20261223-copycleanup1"),
    "settings": () => import("./features/settings.js?v=20261228-accountdelete1"),
    "chat": () => import("./features/chat.js?v=20261222-menufix3"),
    "notifications": () => import("./features/notifications.js?v=20261222-pushpermission1"),
    "profile": () => import("./features/profile.js?v=20261226-secfix1"),
    "calls": () => import("./features/calls.js?v=20261224-teamscallui4")
  };
  const styleUrls = {
    "calls": "/assets/css/kuro-call-meeting.css?v=20261224-teamscallui5",
    "story-viewer": "/assets/css/kuro-story-viewer.css?v=20261225-storyedit1"
  };
  const routes = {
    home: "home", search: "search", discover: "home", thread: "home", workspace: "home",
    community: "community", chat: "chat", notif: "notifications",
    profile: "profile", "profile-edit": "profile", settings: "settings"
  };
  const functionFeatures = {"openKuroSearch":"search","loadSearch":"search","upd":"home","feedPostTimestamp":"home","feedPostEngagement":"home","sortFeedItems":"home","feedEmptyMessage":"home","feedCacheKey":"home","renderCachedFeed":"home","loadFeed":"home","refreshSavedCollectionControls":"home","storySeenStorageKey":"home","storySeenKey":"home","loadStorySeenIds":"home","saveStorySeenIds":"home","markStorySeen":"home","loadStories":"home","latestStoryItem":"home","addStoryBubble":"home","renderStories":"home","openStoryComposer":"home","openStoryGroup":"home","renderStoryViewer":"home","sendStoryReply":"home","closeStoryViewer":"home","postMediaList":"home","quotePreviewCard":"home","syncPostLikeState":"home","syncPostRepostState":"home","syncSavedPostState":"home","postEl":"home","openUser":"home","applyFeedDensity":"home","getDiscoverDataShared":"home","loadTrends":"home","loadUsers":"home","readDiscoverPrefs":"home","writeDiscoverPrefs":"home","getDiscoverData":"home","saveDiscoverInterests":"home","discoverCard":"home","renderDiscover":"home","loadDiscover":"home","openComposerModal":"posts","closeComposerModal":"posts","clearVideoAttachment":"posts","renderComposerVideoPreview":"posts","setImg":"posts","setVideoFile":"posts","hideHashtagSuggestions":"posts","hashtagTokenAtCaret":"posts","renderHashtagSuggestions":"posts","insertHashtagSuggestion":"posts","scheduleHashtagSuggestions":"posts","openSavedCollections":"posts","openPostCollectionDialog":"posts","openPostEditor":"posts","openPostSafetyMenu":"posts","openQuoteComposer":"posts","openThread":"posts","openInlineThread":"posts","loadInlineThread":"posts","renderReplyBranches":"posts","loadThread":"posts","resolveCommunityRole":"community","communityRoleBadgeData":"community","hydrateCommunityMembers":"community","appendCommunityRoleBadge":"community","updateCommunityComposer":"community","loadComms":"community","renderRail":"community","loadChs":"community","loadMembers":"community","renderMembers":"community","clearCommunityReply":"community","setCommunityReply":"community","closeCommunityMessageMenu":"community","openCommunityMessageMenu":"community","highlightCommunityMentions":"community","jumpToCommunityMessage":"community","appendCommunityReactions":"community","appendCommunityMedia":"community","appendCommunityPoll":"community","appendCommunityEvent":"community","msgEl":"community","communityMessageMentionsMe":"community","notifyCommunityMessageUpdates":"community","communityMessageSignature":"community","renderCommunityMessageList":"community","loadChMsgs":"community","updateCommunityMessageCache":"community","renderCommunityMessageUpdate":"community","sendPendingCommunityMessage":"community","retryCommunityMessage":"community","cSend":"community","openCommunityCreateTools":"community","openCommunityAdminTools":"community","runDialogAction":"community","openJoinDlg":"community","loadCommunityNotificationSettings":"community","readCommunitySettings":"community","writeCommunitySettings":"community","recordCommunityAudit":"community","settingsHasCustomRoles":"community","getCommunityCustomRoles":"community","hasCommunityPermission":"community","canManageChannels":"community","openCommSettings":"community","openChSettings":"community","openMember":"community","loadSettingsPage":"settings","openFeatureModal":"settings","clearChatReply":"chat","setChatReply":"chat","chatEmptyState":"chat","appendChatSystemEventRow":"chat","setChatSelectionControls":"chat","clearSelectedConversation":"chat","buildGroupMemberPicker":"chat","syncChatHeader":"chat","closeChatSettingsMenu":"chat","openChatSettingsMenu":"chat","updateConversationUnreadState":"chat","selectConv":"chat","loadConvs":"chat","closeKuroMentionPicker":"chat","normalizeKuroMentionPeople":"chat","loadKuroMentionPeople":"chat","positionKuroMentionPicker":"chat","chooseKuroMention":"chat","renderKuroMentionPicker":"chat","updateKuroMentionPicker":"chat","handleKuroMentionKeydown":"chat","appendChatText":"chat","appendUrlPreview":"chat","appendChatMedia":"chat","toggleChatMessageReaction":"chat","appendChatReactions":"chat","closeChatMessageMenu":"chat","openProfileShareDialog":"chat","openChatMessageMenu":"chat","openChatMessageEditor":"chat","loadMsgs":"chat","createClientMessageId":"chat","updateChatMessageCache":"chat","renderChatMessageUpdate":"chat","sendPendingChatMessage":"chat","retryChatMessage":"chat","sendChat":"chat","refreshFollowingFeedAfterFollowChange":"notifications","followAndPush":"notifications","kuroPushAccessToken":"notifications","kuroPushSubscriptionRequest":"notifications","sendKuroPushNotificationsFromResponse":"notifications","sendKuroPushEvent":"notifications","kuroPushDecodeKey":"notifications","enableKuroPush":"notifications","disableKuroPush":"notifications","testKuroPush":"notifications","getNotificationKind":"notifications","markNotificationRead":"notifications","chatNotificationDetails":"notifications","notificationHasScopeId":"notifications","notificationBelongsToChat":"notifications","markChatNotificationsRead":"notifications","scheduleChatNotificationAutoRead":"notifications","scheduleChatReadStateRefresh":"notifications","scheduleCommunityReadStateRefresh":"notifications","scheduleChatReadReceipt":"notifications","scheduleCommunityReadReceipt":"notifications","loadNotifs":"notifications","openNotificationConversation":"notifications","showRelationships":"profile","safeProfileExternalUrl":"profile","renderPublicProfileExternalAccounts":"profile","mountProfileExternalAccountManager":"profile","loadPublicExternalAccounts":"profile","loadProfile":"profile","profileEditValues":"profile","profileEditHasChanges":"profile","paintProfileEditor":"profile","validateProfileEditUrls":"profile","saveProfileEdit":"profile","playKuroCallTone":"calls","clearKuroCallToneTimeouts":"calls","stopKuroCallTone":"calls","scheduleKuroCallNotes":"calls","playKuroCallTonePattern":"calls","startKuroCallTone":"calls","playKuroCallCue":"calls","formatKuroCallTime":"calls","updateKuroCallClock":"calls","startKuroCallClock":"calls","markKuroCallConnected":"calls","loadKuroAgoraSdk":"calls","kuroCallPayload":"calls","clearKuroCallPushNotification":"calls","restoreKuroCallFromPush":"calls","syncKuroCallMiniBar":"calls","setKuroCallMinimized":"calls","updateKuroCallStatus":"calls","renderKuroCallUi":"calls","getKuroCallRemoteProfile":"calls","addKuroCallTile":"calls","setKuroCallTileVideo":"calls","updateKuroCallVisualMode":"calls","syncKuroCallHeaderAvatar":"calls","rememberKuroCallParticipant":"calls","requestKuroCallToken":"calls","joinKuroAgoraCall":"calls","finishKuroCall":"calls","startKuroCall":"calls","answerKuroCall":"calls","rejectKuroCall":"calls","handleKuroCallSignal":"calls","setKuroCallControlLabel":"calls","toggleKuroCallMic":"calls","toggleKuroCallCamera":"calls","toggleKuroCallScreenShare":"calls","stopKuroCallScreenShare":"calls","syncKuroCallKeyboardOffset":"calls"};
  const dependencies = {
    "posts": ["home"],
    "community": ["chat"],
    "settings": ["home"],
    "notifications": ["chat"],
    "profile": ["home"]
  };
  const loaded = new Map();
  const pending = new Map();
  const loadedStyles = new Set();
  const pendingStyles = new Map();
  function loadStyle(name) {
    if (loadedStyles.has(name)) return Promise.resolve();
    if (pendingStyles.has(name)) return pendingStyles.get(name);
    const href = styleUrls[name];
    if (!href) return Promise.reject(new Error("Unknown KURO SNS feature stylesheet: " + name));
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.dataset.kuroFeatureStyle = name;
    const request = new Promise((resolve, reject) => {
      link.onload = () => {
        loadedStyles.add(name);
        pendingStyles.delete(name);
        resolve();
      };
      link.onerror = () => {
        pendingStyles.delete(name);
        link.remove();
        reject(new Error("Unable to load KURO SNS feature stylesheet: " + name));
      };
    });
    pendingStyles.set(name, request);
    document.head.appendChild(link);
    return request;
  }
  function load(name) {
    if (loaded.has(name)) return Promise.resolve(loaded.get(name));
    if (!pending.has(name)) {
      const importer = importers[name];
      if (!importer) return Promise.reject(new Error("Unknown KURO SNS feature: " + name));
      const request = (async () => {
        for (const dependency of dependencies[name] || []) await load(dependency);
        if (name === "calls") await loadStyle("calls");
        const module = await importer();
        loaded.set(name, module);
        pending.delete(name);
        return module;
      })().catch(error => {
        pending.delete(name);
        console.error("KURO SNS feature import failed:", name, error);
        throw error;
      });
      pending.set(name, request);
    }
    return pending.get(name);
  }
  function proxyFunction(name, feature) {
    return function () {
      const args = arguments, module = loaded.get(feature);
      if (module && typeof module[name] === "function") return module[name].apply(window, args);
      return load(feature).then(resolved => {
        const fn = resolved[name];
        if (typeof fn !== "function") throw new Error("Missing export: " + name);
        return fn.apply(window, args);
      }).catch(error => {
        console.error("KURO SNS feature call failed:", name, error);
        if (typeof window.toast === "function") window.toast("機能を読み込めませんでした。再度お試しください。");
        return undefined;
      });
    };
  }
  Object.keys(functionFeatures).forEach(name => { window[name] = proxyFunction(name, functionFeatures[name]); });
  function restorePendingCall() {
    if (!new URLSearchParams(window.location.search).has("call")) return Promise.resolve(false);
    return load("calls").then(module => {
      if (typeof module.restoreKuroCallFromPush === "function") module.restoreKuroCallFromPush();
      return true;
    }).catch(error => { console.error("KURO SNS pending call restore failed:", error); return false; });
  }
  window.KuroSNSFeatures = { load, loadStyle, isLoaded: name => loaded.has(name), featureForRoute: name => routes[name] || null, restorePendingCall, dependencies };
})();
