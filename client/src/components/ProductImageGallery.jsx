import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import ProductExploreDialog from './ProductExploreDialog';
import '../styles/ProductImageGallery.css';
import { useTranslation } from 'react-i18next';

export default function ProductImageGallery({ images = [], productName = 'Product' }) {
  const { t } = useTranslation();
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [failedImages,setFailedImages]=useState([]);

  // Handle empty images gracefully
  const validImages = Array.isArray(images) ? images.filter(image=>typeof image==='string'&&image&&!failedImages.includes(image)) : [];
  const hasImages = validImages.length > 0;

  const handlePrevious = () => {
    setActiveImageIndex((prev) =>
      prev === 0 ? validImages.length - 1 : prev - 1
    );
  };

  const handleNext = () => {
    setActiveImageIndex((prev) =>
      prev === validImages.length - 1 ? 0 : prev + 1
    );
  };

  const handleThumbnailClick = (index) => {
    setActiveImageIndex(index);
  };

  const handleMainImageClick = () => {
    setLightboxOpen(true);
  };

  const closeLightbox = () => {
    setLightboxOpen(false);
  };

  if (!hasImages) {
    return (
      <div className="pig-container">
        <div className="pig-main-placeholder">
          <div className="pig-placeholder-content">
          <svg
              className="pig-placeholder-icon"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
              />
            </svg>
            <p className="pig-placeholder-text">{t('productGallery.noImage')}</p>
          </div>
        </div>
      </div>
    );
  }

  const displayedIndex=Math.min(activeImageIndex,validImages.length-1);
  const currentImage = validImages[displayedIndex];

  return (
    <div className="pig-container">
      {/* Main Image */}
      <div className="pig-main-container">
        <button type="button" className="pig-main-image-button" aria-label={t('marketplace.viewFullscreen')} onClick={handleMainImageClick} data-track="product_explore_image_open">
          <img src={currentImage} alt={t('productGallery.imageAlt', { productName, index: displayedIndex + 1 })} className="pig-main-image" onError={()=>{setFailedImages(prev=>[...prev,currentImage]);setActiveImageIndex(0);setLightboxOpen(false);}}/>
        </button>
        {validImages.length > 1 && (
          <>
            <button
              onClick={handlePrevious}
              className="pig-nav-button pig-nav-prev"
              aria-label={t('productGallery.previousImage')} data-track="ui.a1d467ab4d.1"
            >
              <ChevronLeft size={24} />
            </button>
            <button
              onClick={handleNext}
              className="pig-nav-button pig-nav-next"
              aria-label={t('productGallery.nextImage')} data-track="ui.a1d467ab4d.2"
            >
              <ChevronRight size={24} />
            </button>
          </>
        )}
        <div className="pig-image-counter">
          {activeImageIndex + 1} / {validImages.length}
        </div>
      </div>

      {/* Thumbnails */}
      {validImages.length > 1 && (
        <div className="pig-thumbnails-container">
          {validImages.map((image, index) => (
            <button
              key={index}
              onClick={() => handleThumbnailClick(index)}
              className={`pig-thumbnail ${
                index === activeImageIndex ? 'pig-thumbnail-active' : ''
              }`}
              aria-label={t('productGallery.viewImage', { index: index + 1 })}
              aria-current={index === activeImageIndex} data-track="ui.a1d467ab4d.3"
            >
              <img src={image} alt={t('productGallery.thumbnailAlt', { productName, index: index + 1 })} />
            </button>
          ))}
        </div>
      )}

      {lightboxOpen && (
        <ProductExploreDialog wide title={productName} onClose={closeLightbox}>
          <img src={currentImage} alt={t('productGallery.fullscreenImageAlt',{productName,index:displayedIndex+1})} className="pig-explore-lightbox-image" />
          {validImages.length>1&&<div className="ox-explore-toolbar pig-explore-lightbox-nav">
            <button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={handlePrevious} aria-label={t('productGallery.previousImage')} data-track="ui.a1d467ab4d.5"><ChevronLeft size={22}/></button>
            <span>{displayedIndex+1} / {validImages.length}</span>
            <button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={handleNext} aria-label={t('productGallery.nextImage')} data-track="ui.a1d467ab4d.6"><ChevronRight size={22}/></button>
          </div>}
        </ProductExploreDialog>
      )}
    </div>
  );
}
