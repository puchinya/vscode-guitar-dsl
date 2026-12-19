import type { MessageShape } from './en';

export const ja = {
  menu: {
    main: 'メインメニュー',
    file: 'ファイル',
    edit: '編集',
    view: '表示',
    help: 'ヘルプ'
  },
  action: {
    save: '保存',
    downloadPdf: 'PDFを出力',
    help: 'ヘルプ',
    settings: '設定',
    close: '閉じる',
    newScore: '新しい楽譜',
    explorerOptions: 'エクスプローラーのオプション',
    importFile: 'ファイルを読み込む…',
    googleDriveOptions: 'Google Drive のオプション'
  },
  drive: {
    name: 'Google Drive',
    library: 'ライブラリ',
    connectionState: 'Google Drive: {status}',
    onThisDevice: 'このデバイス',
    status: {
      connected: '接続済み',
      connecting: '接続中…',
      reauth: '再接続',
      reauthDescription: 'Google Drive の再認証が必要です',
      offline: 'オフライン',
      disconnected: '未接続'
    },
    action: {
      connect: '接続',
      connecting: '接続中…',
      reconnect: 'Drive に再接続'
    },
    unavailableOffline: 'オフラインではDriveを利用できません',
    connectToShowFiles: '接続するとDriveのファイルが表示されます',
    chooseDestinationFolder: 'GuitarDSL ライブラリを設定してください',
    emptyLibrary: '楽譜やフォルダーはありません',
    importFromDrive: 'Google Drive からインポート…',
    newFolder: '新しいフォルダー…',
    refreshLibrary: '更新'
  },
  common: {
    collapse: '折りたたむ',
    expand: '展開',
    loading: '読み込み中…',
    noScores: '楽譜がありません'
  },
  explorer: {
    title: 'エクスプローラー',
    files: 'ファイル'
  },
  tabs: {
    openDocumentsAndViews: '開いている文書とワークスペース表示',
    closeDocument: '閉じる {name}',
    workspaceView: 'ワークスペース表示',
    sourceView: 'ソース表示',
    splitView: '分割表示',
    scoreView: '譜面表示',
    welcome: 'ようこそ',
    closeWelcome: 'ようこそを閉じる'
  },
  problems: {
    title: '問題',
    close: '問題を閉じる',
    severity: '重要度',
    severityType: {
      error: 'error',
      warning: 'warning',
      info: 'info'
    },
    file: 'ファイル',
    location: '行:列',
    message: 'メッセージ',
    empty: '問題はありません'
  },
  developerLog: {
    title: '開発者ログ',
    close: '開発者ログを閉じる',
    show: '開発者ログを表示',
    search: 'ログを検索',
    level: 'レベル',
    category: 'カテゴリ',
    session: 'セッション',
    all: 'すべて',
    copy: '選択行をコピー',
    export: 'すべてのログを書き出す',
    clear: 'ログを消去',
    followTail: '最新ログに追従',
    empty: 'ログはありません',
    noMatches: '一致するログはありません',
    persistenceUnavailable: 'ログを保存できません。ワークスペースは引き続き使用できます。',
    dropped: '未保存のログ {count} 件を破棄しました。',
    queued: '保存待ち {count} 件',
    committed: '保存済み {count} 件',
    selected: '{count} 件を選択中',
    clearConfirm: '保存済みと表示中の開発者ログをすべて消去しますか？',
    copyFailed: '選択したログをコピーできませんでした。',
    exportFailed: 'ログを書き出せませんでした。',
    clearFailed: '保存済みログを消去できませんでした。',
    levelNames: { TRACE: 'トレース', DEBUG: 'デバッグ', INFO: '情報', WARN: '警告', ERROR: 'エラー' },
    categoryNames: {
      App: 'アプリ', Workspace: 'ワークスペース', Storage: 'ストレージ', Compiler: 'コンパイラー', Preview: 'プレビュー',
      Playback: '再生', Inspector: 'インスペクター', PDF: 'PDF', AudioMIR: 'AudioMIR', PWA: 'PWA', System: 'システム',
      DriveOAuth: 'Drive OAuth', DriveSession: 'Drive セッション', DrivePicker: 'Drive Picker', DriveFiles: 'Drive ファイル',
      DriveAppData: 'Drive appData', DriveHTTP: 'Drive HTTP', Logger: 'ロガー'
    }
  },
  workspace: {
    tools: 'ワークスペースツール',
    toggleExplorer: 'エクスプローラーの表示切替',
    score: '楽譜ワークスペース',
    resizeExplorer: 'Explorer の幅を変更',
    resizeSourceAndScore: 'ソースと譜面の幅を変更',
    resizeInspector: 'Inspector の幅を変更',
    resizeProblems: '問題パネルの高さを変更',
    resizeDeveloperLog: '開発者ログの高さを変更',
    toolWindows: 'ツールウィンドウ',
    toggleInspector: 'Inspector の表示切替',
    toggleTutorial: 'チュートリアルの表示切替'
  },
  inspector: {
    title: 'インスペクタ',
    options: 'Inspector のオプション',
    tutorial: 'チュートリアル',
    welcomePlaceholder: '設定を編集するには、楽譜を選択または作成してください。'
  },
  about: {
    title: 'GuitarDSL について',
    product: 'GuitarDSL Web',
    version: 'バージョン {version}',
    license: 'MIT License',
    source: 'ソースコード（GitHub）',
    support: 'サポートに問い合わせる'
  },
  welcome: {
    heading: 'GuitarDSL へようこそ',
    subtitle: 'GuitarDSLは、コード進行やストローク、歌詞、メロディ、TABをテキストで編集し、譜面として確認できるギター譜エディターです。楽譜はこの端末に保存でき、必要に応じてGoogle Driveも利用できます。',
    start: 'はじめる',
    create: '新しい楽譜を作成',
    connect: 'Google Drive に接続して利用',
    connected: 'Google Drive 接続済み',
    driveHint: '左側のEXPLORERからGoogle Driveの楽譜を管理できます。',
    driveOffline: 'オフラインではGoogle Driveを利用できません',
    driveOfflineHint: 'オンラインに戻ってから再接続してください。この端末の楽譜は引き続き利用できます。',
    tutorial: 'チュートリアルを開始',
    storage: '保存について',
    storageText: '楽譜と下書きはこの端末に保存されます。Google Drive は任意で、利用を選んだときだけ接続します。',
    links: 'リンク',
    help: 'ヘルプ',
    terms: '利用規約',
    licenses: 'ライセンス（MIT/OSS）',
    privacy: 'プライバシーポリシー',
    source: 'ソースコード（GitHub）',
    suppress: '次回からこの画面を表示しない',
    storageError: '設定を保存できませんでした。変更前の設定を維持しています。'
  },
  pwa: {
    title: 'アプリの更新',
    updateReady: 'GuitarDSL の更新があります',
    saveBeforeReload: '更新の前に編集中の内容を保存します。再読み込み後は元に戻す履歴が失われる場合があります。',
    later: '後で',
    checking: '確認中…',
    update: '更新する'
  },
  status: {
    workspace: 'ワークスペースの状態',
    cursorPosition: '行 1, 列 1',
    previewLoading: '譜面を読み込み中',
    ready: '準備完了',
    offline: 'オフライン'
  },
  help: {
    topics: 'ヘルプのトピック',
    openNewTab: 'ヘルプを新しいタブで開く'
  }
} satisfies MessageShape<typeof import('./en').en>;
