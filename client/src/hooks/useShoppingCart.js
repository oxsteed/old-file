import { useState, useCallback, useEffect, useRef } from 'react';
import { cartApi, shareApi } from '../api/marketplaceApi';
import { toast } from 'sonner';
import i18next from 'i18next';

/**
 * Custom hook for managing shopping cart state and operations
 * Provides cart CRUD, item management, templates, and sharing
 */
export const useShoppingCart = (cartId) => {
  const [cart, setCart] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [pendingRows, setPendingRows] = useState(new Set());
  const actionTail = useRef(new Map());
  const scope = useRef(cartId);
  scope.current = cartId;
  const mutationVersion = useRef(0);
  const serializeItem = useCallback((itemId, action) => {
    const key = JSON.stringify([cartId, itemId]);
    const prior = actionTail.current.get(key) || Promise.resolve();
    setPendingRows(prev => new Set([...prev, key]));
    const next = prior.catch(() => {}).then(action);
    actionTail.current.set(key, next);
    const finish = () => {
      if (actionTail.current.get(key) === next) {
        actionTail.current.delete(key);
        setPendingRows(prev => { const result = new Set(prev); result.delete(key); return result; });
      }
    };
    next.then(finish, finish);
    return next;
  }, [cartId]);

  // Fetch cart details
  const fetchCart = useCallback(async () => {
    if (!cartId) return;

    setLoading(true);
    setError(null);

    const version = mutationVersion.current;
    try {
      const { data } = await cartApi.getCart(cartId);
      if (scope.current !== cartId || version !== mutationVersion.current) return;
      setCart(data);
      setItems(data.items || []);
    } catch (err) {
      const message = err.response?.data?.error || i18next.t('shoppingCart.errors.loadCart');
      setError(message);
      toast.error(message);
    } finally {
      if (scope.current === cartId) setLoading(false);
    }
  }, [cartId]);

  // Fetch cart on mount or when cartId changes
  useEffect(() => {
    if (cartId) {
      setCart(null);
      setItems([]);
      fetchCart();
    }
  }, [cartId, fetchCart]);

  // Add item to cart
  const addItem = useCallback(
    async (productId, quantity = 1, notes) => {
      try {
        const { data } = await cartApi.addItem(cartId, productId, quantity, notes);
        mutationVersion.current++;
        if (scope.current === cartId) setItems(prev => [...prev.filter(item => item.id !== data.id), data]);
        toast.success(i18next.t('shoppingCart.toast.itemAdded'));
        return data;
      } catch (err) {
        const message = err.response?.data?.error || i18next.t('shoppingCart.errors.addItem');
        toast.error(message);
        throw err;
      }
    },
    [cartId]
  );

  // Update item in cart
  const updateItem = useCallback(
    (itemId, quantity, notes) => serializeItem(itemId, async () => {
      try {
        const { data } = await cartApi.updateItem(cartId, itemId, quantity, notes);
        if (!data?.id) throw new Error('Cart item update was not acknowledged');
        mutationVersion.current++;
        if (scope.current === cartId) setItems(prev => prev.map(item => item.id === itemId ? { ...item, ...data } : item));
        toast.success(i18next.t('shoppingCart.toast.itemUpdated'));
        return data;
      } catch (err) {
        const message = err.response?.data?.error || i18next.t('shoppingCart.errors.updateItem');
        toast.error(message);
        throw err;
      }
    }),
    [cartId, serializeItem]
  );

  // Remove item from cart
  const removeItem = useCallback(
    itemId => serializeItem(itemId, async () => {
      try {
        await cartApi.removeItem(cartId, itemId);
        mutationVersion.current++;
        if (scope.current === cartId) setItems(prev => prev.filter(item => item.id !== itemId));
        toast.success(i18next.t('shoppingCart.toast.itemRemoved'));
      } catch (err) {
        const message = err.response?.data?.error || i18next.t('shoppingCart.errors.removeItem');
        toast.error(message);
        throw err;
      }
    }),
    [cartId, serializeItem]
  );

  // Update cart metadata
  const updateCart = useCallback(
    async (name, description, status) => {
      try {
        const { data } = await cartApi.updateCart(cartId, name, description, status);
        setCart({ ...cart, ...data });
        toast.success(i18next.t('shoppingCart.toast.cartUpdated'));
        return data;
      } catch (err) {
        const message = err.response?.data?.error || i18next.t('shoppingCart.errors.updateCart');
        toast.error(message);
        throw err;
      }
    },
    [cartId, cart]
  );

  // Delete cart
  const deleteCart = useCallback(async () => {
    try {
      await cartApi.deleteCart(cartId);
      toast.success(i18next.t('shoppingCart.toast.cartDeleted'));
      setCart(null);
      setItems([]);
    } catch (err) {
      const message = err.response?.data?.error || i18next.t('shoppingCart.errors.deleteCart');
      toast.error(message);
      throw err;
    }
  }, [cartId]);

  // Save as template
  const saveAsTemplate = useCallback(
    async (templateName) => {
      try {
        const { data } = await cartApi.saveAsTemplate(cartId, templateName);
        setCart({ ...cart, ...data, is_template: true });
        toast.success(i18next.t('shoppingCart.toast.savedAsTemplate'));
        return data;
      } catch (err) {
        const message = err.response?.data?.error || i18next.t('shoppingCart.errors.saveTemplate');
        toast.error(message);
        throw err;
      }
    },
    [cartId, cart]
  );

  // Share cart
  const shareCart = useCallback(
    async (customerId, canModify = true, expiresInDays) => {
      try {
        const { data } = await shareApi.shareCart(
          cartId,
          customerId,
          canModify,
          expiresInDays
        );
        toast.success(i18next.t('shoppingCart.toast.shared'));
        return data;
      } catch (err) {
        const message = err.response?.data?.error || i18next.t('shoppingCart.errors.shareCart');
        toast.error(message);
        throw err;
      }
    },
    [cartId]
  );

  // D-3201: only the subtotal is known before checkout. Tax depends on
  // the funding source and delivery jurisdiction and is computed by the
  // checkout tax engine, so it stays unknown here; the invented flat
  // 10% tax and the total built on it are deleted.
  const calculateTotals = useCallback(() => {
    const subtotal = items.reduce((sum, item) => {
      return sum + (item.unit_price_cents || 0) * item.quantity;
    }, 0);

    return { subtotal, tax: null, total: null };
  }, [items]);

  return {
    // State
    cart,
    items,
    loading,
    error,
    isItemPending: id => pendingRows.has(JSON.stringify([cartId,id])),

    // Actions
    addItem,
    updateItem,
    removeItem,
    updateCart,
    deleteCart,
    saveAsTemplate,
    shareCart,
    fetchCart,

    // Utilities
    calculateTotals,
    itemCount: items.length,
  };
};

export default useShoppingCart;
