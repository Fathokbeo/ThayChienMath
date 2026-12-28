import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { isAxiosError } from 'axios'
import './index.css'
import App from './App.tsx'
import { initBackButton } from './lib/native'
import { toast } from './components/Toast'

initBackButton() // chỉ có tác dụng trong app Android

// Bấm lưu / xóa... mà máy chủ báo lỗi hoặc mất mạng, chỗ bấm chưa tự báo → báo chung ở đây, không để im lặng
window.addEventListener('unhandledrejection', (e) => {
  if (!isAxiosError(e.reason) || e.reason.config?.method === 'get' || e.reason.response?.status === 401) return
  toast.error(e.reason.response?.data?.error || 'Chưa làm được: không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.')
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
