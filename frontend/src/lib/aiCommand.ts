import { useCallback, useEffect, useState } from 'react';
import api from './api';

export type NoteScope = 'this' | 'all';

type AiCommandResponse = { command?: string | null };

// Tải và quản lý câu lệnh chung cho AI của tài khoản đang đăng nhập
export function useSavedCommand(autoLoad = true) {
  const [saved, setSaved] = useState('');
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async (): Promise<string> => {
    try {
      const { data } = await api.get<AiCommandResponse>('/auth/ai-command');
      const cmd = typeof data?.command === 'string' ? data.command : '';
      setSaved(cmd);
      setLoaded(true);
      return cmd;
    } catch {
      setSaved('');
      setLoaded(true);
      return '';
    }
  }, []);

  useEffect(() => {
    if (!autoLoad) return;
    let active = true;
    api.get<AiCommandResponse>('/auth/ai-command')
      .then(({ data }) => {
        if (!active) return;
        setSaved(typeof data?.command === 'string' ? data.command : '');
        setLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setSaved('');
        setLoaded(true);
      });
    return () => { active = false; };
  }, [autoLoad]);

  const clearSaved = useCallback(async () => {
    await api.put<AiCommandResponse>('/auth/ai-command', { command: '' });
    setSaved('');
    setLoaded(true);
  }, []);

  return { saved, loaded, clearSaved, reload, setSaved };
}
