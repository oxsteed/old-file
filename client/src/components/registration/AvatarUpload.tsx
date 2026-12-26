// client/src/components/registration/AvatarUpload.tsx
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Upload, User } from 'lucide-react';

interface Props {
  onFileSelect: (file: File) => void;
}

export default function AvatarUpload({ onFileSelect }: Props) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return; // 5MB max
    setPreview(URL.createObjectURL(file));
    onFileSelect(file);
  };

  const trigger = () => inputRef.current?.click();

  return (
    <div className="flex items-center gap-4 mb-5">
      {/* Preview circle */}
      <button
        type="button"
        onClick={trigger}
        className="relative w-[72px] h-[72px] rounded-full bg-surf-gray-800 border-2 border-dashed border-line-gray-600 hover:border-line-orange-500 flex items-center justify-center overflow-hidden shrink-0 transition-colors group"
        title={t('register.avatarUploadTitle')}
      >
        {preview ? (
          <img src={preview} alt={t('register.profilePreviewAlt')} className="absolute inset-0 w-full h-full object-cover" />
        ) : (
          <User size={28} className="text-fg-gray-muted group-hover:text-fg-gray-muted transition-colors" strokeWidth={1.5} />
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={handleChange}
          className="sr-only"
          aria-label={t('register.uploadPictureAria')}
        />
      </button>

      {/* Meta */}
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium text-fg-white">{t('register.profilePhotoLabel')}</span>
        <span className="text-xs text-fg-gray-muted">{t('register.profilePhotoHint')}</span>
        <button
          type="button"
          onClick={trigger}
          className="inline-flex items-center gap-1 text-xs font-medium text-fg-orange-muted hover:bg-orange-500/10 rounded px-1.5 py-0.5 mt-1 transition-colors w-fit"
        >
          <Upload size={12} />
          {t('register.uploadPhoto')}
        </button>
      </div>
    </div>
  );
}
