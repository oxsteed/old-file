import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Heart } from 'lucide-react';
import { toolRentalsApi } from '../api/toolRentals';
import toast from 'react-hot-toast';
import './ToolFavoriteButton.css';
import useAuth from '../hooks/useAuth';
import {useNavigate} from 'react-router-dom';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../api/authSessionEpoch';

interface ToolFavoriteButtonProps {
  toolId: number;
  onFavoriteChange?: (favorited: boolean) => void;
}

const ToolFavoriteButton: React.FC<ToolFavoriteButtonProps> = ({ toolId, onFavoriteChange }) => {
  const { t } = useTranslation();
  const {user}=useAuth();const navigate=useNavigate();const generation=useRef(0),lock=useRef(false);
  const [isFavorited, setIsFavorited] = useState<boolean|null>(null);
  const [loading, setLoading] = useState(false);

  const checkFavorited=useCallback(async()=>{
    const token=++generation.current,epoch=currentAuthEpoch();
    setIsFavorited(null);
    if(!user?.id)return;
    try{const state=await toolRentalsApi.isFavorited(toolId);if(token===generation.current&&isCurrentAuthEpoch(epoch)&&typeof state==='boolean')setIsFavorited(state);}
    catch{if(token===generation.current&&isCurrentAuthEpoch(epoch))setIsFavorited(null);}
  },[toolId,user?.id]);
  useEffect(()=>{void checkFavorited();return()=>{generation.current++;};},[checkFavorited]);
  const handleToggleFavorite=async(e:React.MouseEvent)=>{
    e.stopPropagation();
    if(!user?.id){navigate('/login?next='+encodeURIComponent('/tool-rentals/'+toolId));return;}
    if(lock.current)return;
    if(isFavorited===null){void checkFavorited();return;}
    const token=++generation.current,epoch=currentAuthEpoch();lock.current=true;setLoading(true);
    try{
      const result=await toolRentalsApi.toggleFavorite(toolId);
      if(token!==generation.current||!isCurrentAuthEpoch(epoch))return;
      if(typeof result?.favorited!=='boolean'){void checkFavorited();return;}
      setIsFavorited(result.favorited);
      toast.success(result.favorited?t('toolRentals.addedToFavorites'):t('toolRentals.removedFromFavorites'));
      onFavoriteChange?.(result.favorited);
      // Analytics failure is not failure of a successfully committed favorite.
      try{await toolRentalsApi.trackEvent(toolId,'favorite',{favorited:result.favorited,timestamp:new Date().toISOString()});}catch{}
    }catch{
      if(token===generation.current&&isCurrentAuthEpoch(epoch)){toast.error(t('errors.generic'));void checkFavorited();}
    }finally{lock.current=false;if(isCurrentAuthEpoch(epoch))setLoading(false);}
  };
  return (
    <button
      onClick={handleToggleFavorite}
      disabled={loading}
      className={`tool-favorite-button ${isFavorited ? 'favorited' : ''}`}
      aria-pressed={isFavorited??undefined} aria-label={!user?.id?t('toolRentalsDir.signInFavorite'):isFavorited===null?t('toolRentalsDir.favoriteUnknown'):isFavorited?t('toolRentalsDir.removeFavorite'):t('toolRentalsDir.addFavorite')} data-track="ui.feb2a59aef.1"
    >
      <Heart className={`w-5 h-5 ${isFavorited ? 'fill-red-500' : ''}`} />
    </button>
  );
};

export default ToolFavoriteButton;
