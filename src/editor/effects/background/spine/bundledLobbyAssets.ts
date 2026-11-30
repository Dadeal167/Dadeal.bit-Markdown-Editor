export const bundledLobbyAssets = import.meta.glob<string>('../../lobby-assets/*.{atlas,skel,png}', {
  eager: true,
  query: '?url&inline',
  import: 'default',
})
