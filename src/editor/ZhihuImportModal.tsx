import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { requestZhihuArticle, readZhihuShare, type ZhihuImportedArticle } from './zhihuImport'
import { ZHIHU_EXT_DOWNLOAD_URL, ZHIHU_EXT_EDGE_STORE_URL, ZHIHU_EXT_REPO_URL, ZHIHU_EXT_VERSION } from './zhihuExtensionDraft'

interface Props {
  initialAddress?: string
  initialTitle?: string
  onPasteLink?(): void
  onImport(article: ZhihuImportedArticle): boolean
  onClose(): void
}

export default function ZhihuImportModal({ initialAddress = '', initialTitle, onPasteLink, onImport, onClose }: Props) {
  const [address, setAddress] = useState(initialAddress)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const request = useRef<AbortController>(null)
  const inputId = useId()
  const helpId = useId()
  const share = readZhihuShare(address)
  const shareTitle = share?.title || (share && address === initialAddress ? initialTitle : undefined)

  useEffect(() => () => request.current?.abort(), [])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (request.current) return
    if (!share) {
      setError('请输入知乎专栏文章或单篇回答的完整网址，或粘贴含有一个知乎链接的分享文案。')
      return
    }
    const controller = new AbortController()
    request.current = controller
    setError('')
    setNotice('正在连接知乎提取器…')
    try {
      const article = await requestZhihuArticle(share.url, controller.signal, setNotice)
      if (!controller.signal.aborted && onImport(article)) onClose()
      else if (!controller.signal.aborted) setError('正文已提取，但浏览器未能保存草稿。请检查可用存储后重试。')
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '无法导入知乎内容。')
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setNotice('')
      }
    }
  }

  return <div className="zh-modal-mask" onKeyDown={(event) => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.stopPropagation(); onClose() }
  }}>
    <form className="zh-modal zh-modal--zhihu-import" role="dialog" aria-modal="true" aria-label="从知乎链接导入" onSubmit={(event) => void submit(event)}>
      <div className="zh-modal__head">
        从知乎链接导入
        <button type="button" className="zh-modal__close" aria-label="关闭导入" onClick={onClose}>✕</button>
      </div>
      <div className="zh-modal__body">
        <label htmlFor={inputId}>知乎文章或回答网址</label>
        <textarea id={inputId} className="zh-input" rows={3} autoFocus
          aria-describedby={helpId} value={address} placeholder="粘贴完整网址或知乎分享文案"
          readOnly={Boolean(notice)} onChange={(event) => { setAddress(event.target.value); setError('') }} />
        {shareTitle && <p className="zh-modal__hint">识别到「{shareTitle}」</p>}
        <p className="zh-modal__hint" id={helpId}>{location.protocol === 'file:'
          ? <>通过桌面提取器或浏览器扩展读取正文，导入为新草稿（<a href={ZHIHU_EXT_EDGE_STORE_URL} target="_blank" rel="noopener noreferrer">Edge 商店一键安装</a>{' · '}<a href={ZHIHU_EXT_DOWNLOAD_URL} download={`Dadealbit-Browser-Extension-v${ZHIHU_EXT_VERSION}.zip`}>离线 ZIP</a>）。</>
          : <>安装 Dadealbit Markdown编辑器专用拓展后刷新此页即可导入：<a href={ZHIHU_EXT_EDGE_STORE_URL} target="_blank" rel="noopener noreferrer">前往 Edge 商店一键安装</a>{' · '}<a href={ZHIHU_EXT_DOWNLOAD_URL} download={`Dadealbit-Browser-Extension-v${ZHIHU_EXT_VERSION}.zip`}>离线 ZIP（v{ZHIHU_EXT_VERSION}）</a>{' · '}<a href={ZHIHU_EXT_REPO_URL} target="_blank" rel="noopener noreferrer">问题反馈</a>。</>}</p>
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="zh-modal__footer">
        <button type="button" className="zh-btn-plain" onClick={onClose}>取消</button>
        {onPasteLink && <button className="zh-btn-plain" type="button" onClick={() => { onClose(); onPasteLink() }}>
          仅粘贴链接
        </button>}
        <button type="submit" className="zh-btn-solid" disabled={Boolean(notice)}>导入知乎内容</button>
      </div>
    </form>
  </div>
}
