--
-- Name: restaurant_inventory_lot_consumptions restaurant_inventory_lot_consumptions_inventory_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lot_consumptions
    ADD CONSTRAINT restaurant_inventory_lot_consumptions_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_lot_consumptions restaurant_inventory_lot_consumptions_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lot_consumptions
    ADD CONSTRAINT restaurant_inventory_lot_consumptions_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.restaurant_inventory_lots(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_lot_consumptions restaurant_inventory_lot_consumptions_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lot_consumptions
    ADD CONSTRAINT restaurant_inventory_lot_consumptions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_lots restaurant_inventory_lots_inventory_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lots
    ADD CONSTRAINT restaurant_inventory_lots_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_lots restaurant_inventory_lots_quarantined_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lots
    ADD CONSTRAINT restaurant_inventory_lots_quarantined_by_fkey FOREIGN KEY (quarantined_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_lots restaurant_inventory_lots_receipt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lots
    ADD CONSTRAINT restaurant_inventory_lots_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES public.restaurant_inventory_receipts(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_lots restaurant_inventory_lots_received_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lots
    ADD CONSTRAINT restaurant_inventory_lots_received_by_fkey FOREIGN KEY (received_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_lots restaurant_inventory_lots_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lots
    ADD CONSTRAINT restaurant_inventory_lots_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_lots restaurant_inventory_lots_transfer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lots
    ADD CONSTRAINT restaurant_inventory_lots_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES public.restaurant_inventory_transfers(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_lots restaurant_inventory_lots_written_off_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lots
    ADD CONSTRAINT restaurant_inventory_lots_written_off_by_fkey FOREIGN KEY (written_off_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_modifier_mappings restaurant_inventory_modifier_mappings_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_modifier_mappings
    ADD CONSTRAINT restaurant_inventory_modifier_mappings_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_modifier_mappings restaurant_inventory_modifier_mappings_inventory_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_modifier_mappings
    ADD CONSTRAINT restaurant_inventory_modifier_mappings_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_modifier_mappings restaurant_inventory_modifier_mappings_modifier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_modifier_mappings
    ADD CONSTRAINT restaurant_inventory_modifier_mappings_modifier_id_fkey FOREIGN KEY (modifier_id) REFERENCES public.food_modifiers(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_modifier_mappings restaurant_inventory_modifier_mappings_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_modifier_mappings
    ADD CONSTRAINT restaurant_inventory_modifier_mappings_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_operation_replays restaurant_inventory_operation_replays_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_operation_replays
    ADD CONSTRAINT restaurant_inventory_operation_replays_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_operation_replays restaurant_inventory_operation_replays_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_operation_replays
    ADD CONSTRAINT restaurant_inventory_operation_replays_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_order_reservations restaurant_inventory_order_reservations_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_order_reservations
    ADD CONSTRAINT restaurant_inventory_order_reservations_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_order_reservations restaurant_inventory_order_reservations_food_order_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_order_reservations
    ADD CONSTRAINT restaurant_inventory_order_reservations_food_order_item_id_fkey FOREIGN KEY (food_order_item_id) REFERENCES public.food_order_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_order_reservations restaurant_inventory_order_reservations_inventory_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_order_reservations
    ADD CONSTRAINT restaurant_inventory_order_reservations_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_order_reservations restaurant_inventory_order_reservations_menu_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_order_reservations
    ADD CONSTRAINT restaurant_inventory_order_reservations_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES public.food_menu_items(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_order_reservations restaurant_inventory_order_reservations_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_order_reservations
    ADD CONSTRAINT restaurant_inventory_order_reservations_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_order_reservations restaurant_inventory_order_reservations_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_order_reservations
    ADD CONSTRAINT restaurant_inventory_order_reservations_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_inventory_purchase_requests restaurant_inventory_purchase_requests_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_purchase_requests
    ADD CONSTRAINT restaurant_inventory_purchase_requests_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_purchase_requests restaurant_inventory_purchase_requests_inventory_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_purchase_requests
    ADD CONSTRAINT restaurant_inventory_purchase_requests_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_purchase_requests restaurant_inventory_purchase_requests_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_purchase_requests
    ADD CONSTRAINT restaurant_inventory_purchase_requests_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_purchase_requests restaurant_inventory_purchase_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_purchase_requests
    ADD CONSTRAINT restaurant_inventory_purchase_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_purchase_requests restaurant_inventory_purchase_requests_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_purchase_requests
    ADD CONSTRAINT restaurant_inventory_purchase_requests_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_purchase_requests restaurant_inventory_purchase_requests_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_purchase_requests
    ADD CONSTRAINT restaurant_inventory_purchase_requests_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_inventory_purchase_requests restaurant_inventory_purchase_requests_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_purchase_requests
    ADD CONSTRAINT restaurant_inventory_purchase_requests_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.restaurant_inventory_suppliers(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_recall_lots restaurant_inventory_recall_lots_disposition_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recall_lots
    ADD CONSTRAINT restaurant_inventory_recall_lots_disposition_by_fkey FOREIGN KEY (disposition_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_recall_lots restaurant_inventory_recall_lots_inventory_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recall_lots
    ADD CONSTRAINT restaurant_inventory_recall_lots_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_recall_lots restaurant_inventory_recall_lots_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recall_lots
    ADD CONSTRAINT restaurant_inventory_recall_lots_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.restaurant_inventory_lots(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_recall_lots restaurant_inventory_recall_lots_recall_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recall_lots
    ADD CONSTRAINT restaurant_inventory_recall_lots_recall_id_fkey FOREIGN KEY (recall_id) REFERENCES public.restaurant_inventory_recalls(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_recall_lots restaurant_inventory_recall_lots_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recall_lots
    ADD CONSTRAINT restaurant_inventory_recall_lots_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_recalls restaurant_inventory_recalls_closed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recalls
    ADD CONSTRAINT restaurant_inventory_recalls_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_recalls restaurant_inventory_recalls_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recalls
    ADD CONSTRAINT restaurant_inventory_recalls_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_recalls restaurant_inventory_recalls_inventory_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recalls
    ADD CONSTRAINT restaurant_inventory_recalls_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_recalls restaurant_inventory_recalls_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recalls
    ADD CONSTRAINT restaurant_inventory_recalls_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_recalls restaurant_inventory_recalls_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recalls
    ADD CONSTRAINT restaurant_inventory_recalls_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.restaurant_inventory_suppliers(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_receipt_lines restaurant_inventory_receipt_lines_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipt_lines
    ADD CONSTRAINT restaurant_inventory_receipt_lines_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_receipt_lines restaurant_inventory_receipt_lines_receipt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipt_lines
    ADD CONSTRAINT restaurant_inventory_receipt_lines_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES public.restaurant_inventory_receipts(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_receipt_lines restaurant_inventory_receipt_lines_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipt_lines
    ADD CONSTRAINT restaurant_inventory_receipt_lines_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_receipts restaurant_inventory_receipts_expected_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipts
    ADD CONSTRAINT restaurant_inventory_receipts_expected_supplier_id_fkey FOREIGN KEY (expected_supplier_id) REFERENCES public.restaurant_inventory_suppliers(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_receipts restaurant_inventory_receipts_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipts
    ADD CONSTRAINT restaurant_inventory_receipts_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_receipts restaurant_inventory_receipts_matched_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipts
    ADD CONSTRAINT restaurant_inventory_receipts_matched_by_fkey FOREIGN KEY (matched_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_receipts restaurant_inventory_receipts_purchase_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipts
    ADD CONSTRAINT restaurant_inventory_receipts_purchase_request_id_fkey FOREIGN KEY (purchase_request_id) REFERENCES public.restaurant_inventory_purchase_requests(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_receipts restaurant_inventory_receipts_received_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipts
    ADD CONSTRAINT restaurant_inventory_receipts_received_by_fkey FOREIGN KEY (received_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_receipts restaurant_inventory_receipts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipts
    ADD CONSTRAINT restaurant_inventory_receipts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_receipts restaurant_inventory_receipts_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipts
    ADD CONSTRAINT restaurant_inventory_receipts_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_inventory_receipts restaurant_inventory_receipts_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipts
    ADD CONSTRAINT restaurant_inventory_receipts_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.restaurant_inventory_suppliers(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_receipts restaurant_inventory_receipts_supplier_mismatch_approved_b_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipts
    ADD CONSTRAINT restaurant_inventory_receipts_supplier_mismatch_approved_b_fkey FOREIGN KEY (supplier_mismatch_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_refund_restores restaurant_inventory_refund_restores_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_refund_restores
    ADD CONSTRAINT restaurant_inventory_refund_restores_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_refund_restores restaurant_inventory_refund_restores_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_refund_restores
    ADD CONSTRAINT restaurant_inventory_refund_restores_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_refund_restores restaurant_inventory_refund_restores_food_order_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_refund_restores
    ADD CONSTRAINT restaurant_inventory_refund_restores_food_order_item_id_fkey FOREIGN KEY (food_order_item_id) REFERENCES public.food_order_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_refund_restores restaurant_inventory_refund_restores_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_refund_restores
    ADD CONSTRAINT restaurant_inventory_refund_restores_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_refund_restores restaurant_inventory_refund_restores_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_refund_restores
    ADD CONSTRAINT restaurant_inventory_refund_restores_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_storage_areas restaurant_inventory_storage_areas_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_storage_areas
    ADD CONSTRAINT restaurant_inventory_storage_areas_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_storage_areas restaurant_inventory_storage_areas_responsible_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_storage_areas
    ADD CONSTRAINT restaurant_inventory_storage_areas_responsible_user_id_fkey FOREIGN KEY (responsible_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_storage_areas restaurant_inventory_storage_areas_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_storage_areas
    ADD CONSTRAINT restaurant_inventory_storage_areas_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_supplier_issues restaurant_inventory_supplier__related_purchase_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_issues
    ADD CONSTRAINT restaurant_inventory_supplier__related_purchase_request_id_fkey FOREIGN KEY (related_purchase_request_id) REFERENCES public.restaurant_inventory_purchase_requests(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_supplier_catalog restaurant_inventory_supplier_catalog_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_catalog
    ADD CONSTRAINT restaurant_inventory_supplier_catalog_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_supplier_catalog restaurant_inventory_supplier_catalog_inventory_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_catalog
    ADD CONSTRAINT restaurant_inventory_supplier_catalog_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_supplier_catalog restaurant_inventory_supplier_catalog_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_catalog
    ADD CONSTRAINT restaurant_inventory_supplier_catalog_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_supplier_catalog restaurant_inventory_supplier_catalog_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_catalog
    ADD CONSTRAINT restaurant_inventory_supplier_catalog_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.restaurant_inventory_suppliers(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_supplier_issues restaurant_inventory_supplier_issues_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_issues
    ADD CONSTRAINT restaurant_inventory_supplier_issues_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_supplier_issues restaurant_inventory_supplier_issues_reported_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_issues
    ADD CONSTRAINT restaurant_inventory_supplier_issues_reported_by_fkey FOREIGN KEY (reported_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_supplier_issues restaurant_inventory_supplier_issues_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_issues
    ADD CONSTRAINT restaurant_inventory_supplier_issues_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_supplier_issues restaurant_inventory_supplier_issues_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_issues
    ADD CONSTRAINT restaurant_inventory_supplier_issues_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_inventory_suppliers restaurant_inventory_suppliers_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_suppliers
    ADD CONSTRAINT restaurant_inventory_suppliers_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_suppliers restaurant_inventory_suppliers_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_suppliers
    ADD CONSTRAINT restaurant_inventory_suppliers_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_transfer_receipts restaurant_inventory_transfer_receipts_received_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfer_receipts
    ADD CONSTRAINT restaurant_inventory_transfer_receipts_received_by_fkey FOREIGN KEY (received_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_transfer_receipts restaurant_inventory_transfer_receipts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfer_receipts
    ADD CONSTRAINT restaurant_inventory_transfer_receipts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_transfer_receipts restaurant_inventory_transfer_receipts_transfer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfer_receipts
    ADD CONSTRAINT restaurant_inventory_transfer_receipts_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES public.restaurant_inventory_transfers(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_transfers restaurant_inventory_transfers_destination_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfers
    ADD CONSTRAINT restaurant_inventory_transfers_destination_item_id_fkey FOREIGN KEY (destination_item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_transfers restaurant_inventory_transfers_from_area_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfers
    ADD CONSTRAINT restaurant_inventory_transfers_from_area_id_fkey FOREIGN KEY (from_area_id) REFERENCES public.restaurant_inventory_storage_areas(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_transfers restaurant_inventory_transfers_from_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfers
    ADD CONSTRAINT restaurant_inventory_transfers_from_location_id_fkey FOREIGN KEY (from_location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_transfers restaurant_inventory_transfers_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfers
    ADD CONSTRAINT restaurant_inventory_transfers_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_transfers restaurant_inventory_transfers_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfers
    ADD CONSTRAINT restaurant_inventory_transfers_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_transfers restaurant_inventory_transfers_received_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfers
    ADD CONSTRAINT restaurant_inventory_transfers_received_by_fkey FOREIGN KEY (received_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_transfers restaurant_inventory_transfers_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfers
    ADD CONSTRAINT restaurant_inventory_transfers_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_transfers restaurant_inventory_transfers_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfers
    ADD CONSTRAINT restaurant_inventory_transfers_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_inventory_transfers restaurant_inventory_transfers_to_area_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfers
    ADD CONSTRAINT restaurant_inventory_transfers_to_area_id_fkey FOREIGN KEY (to_area_id) REFERENCES public.restaurant_inventory_storage_areas(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_transfers restaurant_inventory_transfers_to_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfers
    ADD CONSTRAINT restaurant_inventory_transfers_to_location_id_fkey FOREIGN KEY (to_location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_transfers restaurant_inventory_transfers_transferred_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfers
    ADD CONSTRAINT restaurant_inventory_transfers_transferred_by_fkey FOREIGN KEY (transferred_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_vendor_price_history restaurant_inventory_vendor_price_histor_inventory_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_vendor_price_history
    ADD CONSTRAINT restaurant_inventory_vendor_price_histor_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_vendor_price_history restaurant_inventory_vendor_price_history_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_vendor_price_history
    ADD CONSTRAINT restaurant_inventory_vendor_price_history_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_vendor_price_history restaurant_inventory_vendor_price_history_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_vendor_price_history
    ADD CONSTRAINT restaurant_inventory_vendor_price_history_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_vendor_price_history restaurant_inventory_vendor_price_history_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_vendor_price_history
    ADD CONSTRAINT restaurant_inventory_vendor_price_history_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.restaurant_inventory_suppliers(id) ON DELETE SET NULL;


--
-- Name: restaurant_kiosk_settings restaurant_kiosk_settings_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kiosk_settings
    ADD CONSTRAINT restaurant_kiosk_settings_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_kiosk_settings restaurant_kiosk_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kiosk_settings
    ADD CONSTRAINT restaurant_kiosk_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_kitchen_events restaurant_kitchen_events_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_events
    ADD CONSTRAINT restaurant_kitchen_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_kitchen_events restaurant_kitchen_events_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_events
    ADD CONSTRAINT restaurant_kitchen_events_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE CASCADE;


--
-- Name: restaurant_kitchen_events restaurant_kitchen_events_food_order_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_events
    ADD CONSTRAINT restaurant_kitchen_events_food_order_item_id_fkey FOREIGN KEY (food_order_item_id) REFERENCES public.food_order_items(id) ON DELETE SET NULL;


--
-- Name: restaurant_kitchen_events restaurant_kitchen_events_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_events
    ADD CONSTRAINT restaurant_kitchen_events_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_kitchen_events restaurant_kitchen_events_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_events
    ADD CONSTRAINT restaurant_kitchen_events_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_kitchen_stations restaurant_kitchen_stations_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_stations
    ADD CONSTRAINT restaurant_kitchen_stations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_kitchen_stations restaurant_kitchen_stations_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_stations
    ADD CONSTRAINT restaurant_kitchen_stations_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.restaurant_app_devices(id) ON DELETE SET NULL;


--
-- Name: restaurant_kitchen_stations restaurant_kitchen_stations_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_stations
    ADD CONSTRAINT restaurant_kitchen_stations_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_kitchen_stations restaurant_kitchen_stations_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_stations
    ADD CONSTRAINT restaurant_kitchen_stations_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_labor_borrows restaurant_labor_borrows_borrow_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_borrows
    ADD CONSTRAINT restaurant_labor_borrows_borrow_location_id_fkey FOREIGN KEY (borrow_location_id) REFERENCES public.restaurant_locations(id) ON DELETE CASCADE;


--
-- Name: restaurant_labor_borrows restaurant_labor_borrows_home_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_borrows
    ADD CONSTRAINT restaurant_labor_borrows_home_location_id_fkey FOREIGN KEY (home_location_id) REFERENCES public.restaurant_locations(id) ON DELETE CASCADE;


--
-- Name: restaurant_labor_borrows restaurant_labor_borrows_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_borrows
    ADD CONSTRAINT restaurant_labor_borrows_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_labor_borrows restaurant_labor_borrows_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_borrows
    ADD CONSTRAINT restaurant_labor_borrows_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_labor_borrows restaurant_labor_borrows_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_borrows
    ADD CONSTRAINT restaurant_labor_borrows_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_labor_borrows restaurant_labor_borrows_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_borrows
    ADD CONSTRAINT restaurant_labor_borrows_staff_user_id_fkey FOREIGN KEY (staff_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_labor_jurisdictions restaurant_labor_jurisdictions_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_jurisdictions
    ADD CONSTRAINT restaurant_labor_jurisdictions_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE CASCADE;


--
-- Name: restaurant_labor_jurisdictions restaurant_labor_jurisdictions_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_jurisdictions
    ADD CONSTRAINT restaurant_labor_jurisdictions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_labor_jurisdictions restaurant_labor_jurisdictions_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_jurisdictions
    ADD CONSTRAINT restaurant_labor_jurisdictions_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_labor_policies restaurant_labor_policies_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_policies
    ADD CONSTRAINT restaurant_labor_policies_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_labor_policies restaurant_labor_policies_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_policies
    ADD CONSTRAINT restaurant_labor_policies_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_location_closures restaurant_location_closures_closed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_closures
    ADD CONSTRAINT restaurant_location_closures_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_location_closures restaurant_location_closures_reopened_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_closures
    ADD CONSTRAINT restaurant_location_closures_reopened_by_fkey FOREIGN KEY (reopened_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_location_closures restaurant_location_closures_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_closures
    ADD CONSTRAINT restaurant_location_closures_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_location_labor_policies restaurant_location_labor_policies_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_labor_policies
    ADD CONSTRAINT restaurant_location_labor_policies_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE CASCADE;


--
-- Name: restaurant_location_labor_policies restaurant_location_labor_policies_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_labor_policies
    ADD CONSTRAINT restaurant_location_labor_policies_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_location_labor_policies restaurant_location_labor_policies_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_labor_policies
    ADD CONSTRAINT restaurant_location_labor_policies_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_location_memberships restaurant_location_memberships_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_memberships
    ADD CONSTRAINT restaurant_location_memberships_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_location_memberships restaurant_location_memberships_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_memberships
    ADD CONSTRAINT restaurant_location_memberships_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE CASCADE;


--
-- Name: restaurant_location_memberships restaurant_location_memberships_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_memberships
    ADD CONSTRAINT restaurant_location_memberships_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.business_members(id) ON DELETE CASCADE;


--
-- Name: restaurant_location_memberships restaurant_location_memberships_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_memberships
    ADD CONSTRAINT restaurant_location_memberships_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_location_rate_private restaurant_location_rate_private_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_rate_private
    ADD CONSTRAINT restaurant_location_rate_private_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.restaurant_location_memberships(id) ON DELETE CASCADE;


--
-- Name: restaurant_location_readiness restaurant_location_readiness_launched_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_readiness
    ADD CONSTRAINT restaurant_location_readiness_launched_by_fkey FOREIGN KEY (launched_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_location_readiness restaurant_location_readiness_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_readiness
    ADD CONSTRAINT restaurant_location_readiness_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_location_special_hours restaurant_location_special_hours_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_special_hours
    ADD CONSTRAINT restaurant_location_special_hours_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_location_special_hours restaurant_location_special_hours_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_special_hours
    ADD CONSTRAINT restaurant_location_special_hours_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_location_tip_pool_settings restaurant_location_tip_pool_settings_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_tip_pool_settings
    ADD CONSTRAINT restaurant_location_tip_pool_settings_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE CASCADE;


--
-- Name: restaurant_location_tip_pool_settings restaurant_location_tip_pool_settings_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_tip_pool_settings
    ADD CONSTRAINT restaurant_location_tip_pool_settings_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_location_tip_pool_settings restaurant_location_tip_pool_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_tip_pool_settings
    ADD CONSTRAINT restaurant_location_tip_pool_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_locations restaurant_locations_region_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_locations
    ADD CONSTRAINT restaurant_locations_region_fk FOREIGN KEY (restaurant_id, region_id) REFERENCES public.restaurant_regions(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_locations restaurant_locations_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_locations
    ADD CONSTRAINT restaurant_locations_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_logbook_entries restaurant_logbook_entries_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_logbook_entries
    ADD CONSTRAINT restaurant_logbook_entries_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_logbook_entries restaurant_logbook_entries_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_logbook_entries
    ADD CONSTRAINT restaurant_logbook_entries_location_fk FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_logbook_entries restaurant_logbook_entries_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_logbook_entries
    ADD CONSTRAINT restaurant_logbook_entries_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_logbook_entries restaurant_logbook_entries_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_logbook_entries
    ADD CONSTRAINT restaurant_logbook_entries_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.restaurant_crew_shifts(id) ON DELETE SET NULL;


--
-- Name: restaurant_loyalty_campaign_deliveries restaurant_loyalty_campaign_deliveries_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaign_deliveries
    ADD CONSTRAINT restaurant_loyalty_campaign_deliveries_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.restaurant_loyalty_campaigns(id) ON DELETE CASCADE;


--
-- Name: restaurant_loyalty_campaign_deliveries restaurant_loyalty_campaign_deliveries_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaign_deliveries
    ADD CONSTRAINT restaurant_loyalty_campaign_deliveries_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_loyalty_campaign_deliveries restaurant_loyalty_campaign_deliveries_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaign_deliveries
    ADD CONSTRAINT restaurant_loyalty_campaign_deliveries_location_fk FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_loyalty_campaign_deliveries restaurant_loyalty_campaign_deliveries_notification_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaign_deliveries
    ADD CONSTRAINT restaurant_loyalty_campaign_deliveries_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES public.notifications(id) ON DELETE SET NULL;


--
-- Name: restaurant_loyalty_campaigns restaurant_loyalty_campaigns_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaigns
    ADD CONSTRAINT restaurant_loyalty_campaigns_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_loyalty_campaigns restaurant_loyalty_campaigns_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaigns
    ADD CONSTRAINT restaurant_loyalty_campaigns_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_loyalty_campaigns restaurant_loyalty_campaigns_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaigns
    ADD CONSTRAINT restaurant_loyalty_campaigns_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_loyalty_campaigns restaurant_loyalty_campaigns_segment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaigns
    ADD CONSTRAINT restaurant_loyalty_campaigns_segment_id_fkey FOREIGN KEY (segment_id) REFERENCES public.restaurant_loyalty_segments(id) ON DELETE RESTRICT;


--
-- Name: restaurant_loyalty_campaigns restaurant_loyalty_campaigns_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaigns
    ADD CONSTRAINT restaurant_loyalty_campaigns_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_loyalty_segments restaurant_loyalty_segments_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_segments
    ADD CONSTRAINT restaurant_loyalty_segments_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_loyalty_segments restaurant_loyalty_segments_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_segments
    ADD CONSTRAINT restaurant_loyalty_segments_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_loyalty_segments restaurant_loyalty_segments_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_segments
    ADD CONSTRAINT restaurant_loyalty_segments_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_delivery_marketplace_integrations restaurant_marketplace_store_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_delivery_marketplace_integrations
    ADD CONSTRAINT restaurant_marketplace_store_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id);


--
-- Name: restaurant_marketplace_webhook_receipts restaurant_marketplace_webhook_receipts_integration_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_marketplace_webhook_receipts
    ADD CONSTRAINT restaurant_marketplace_webhook_receipts_integration_id_fkey FOREIGN KEY (integration_id) REFERENCES public.restaurant_delivery_marketplace_integrations(id) ON DELETE CASCADE;


--
-- Name: restaurant_media_flags restaurant_media_flags_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media_flags
    ADD CONSTRAINT restaurant_media_flags_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_media_flags restaurant_media_flags_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media_flags
    ADD CONSTRAINT restaurant_media_flags_media_id_fkey FOREIGN KEY (media_id) REFERENCES public.restaurant_media(id) ON DELETE CASCADE;


--
-- Name: restaurant_media_flags restaurant_media_flags_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media_flags
    ADD CONSTRAINT restaurant_media_flags_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_media_items restaurant_media_items_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media_items
    ADD CONSTRAINT restaurant_media_items_media_id_fkey FOREIGN KEY (media_id) REFERENCES public.restaurant_media(id) ON DELETE CASCADE;


--
-- Name: restaurant_media_items restaurant_media_items_menu_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media_items
    ADD CONSTRAINT restaurant_media_items_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES public.food_menu_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_media_likes restaurant_media_likes_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media_likes
    ADD CONSTRAINT restaurant_media_likes_media_id_fkey FOREIGN KEY (media_id) REFERENCES public.restaurant_media(id) ON DELETE CASCADE;


--
-- Name: restaurant_media_likes restaurant_media_likes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media_likes
    ADD CONSTRAINT restaurant_media_likes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_media_processing_jobs restaurant_media_processing_jobs_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media_processing_jobs
    ADD CONSTRAINT restaurant_media_processing_jobs_media_id_fkey FOREIGN KEY (media_id) REFERENCES public.restaurant_media(id) ON DELETE CASCADE;


--
-- Name: restaurant_media restaurant_media_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media
    ADD CONSTRAINT restaurant_media_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_media restaurant_media_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media
    ADD CONSTRAINT restaurant_media_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_menu_item_station_routes restaurant_menu_item_station_routes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_menu_item_station_routes
    ADD CONSTRAINT restaurant_menu_item_station_routes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_menu_item_station_routes restaurant_menu_item_station_routes_menu_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_menu_item_station_routes
    ADD CONSTRAINT restaurant_menu_item_station_routes_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES public.food_menu_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_menu_item_station_routes restaurant_menu_item_station_routes_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_menu_item_station_routes
    ADD CONSTRAINT restaurant_menu_item_station_routes_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_menu_item_station_routes restaurant_menu_item_station_routes_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_menu_item_station_routes
    ADD CONSTRAINT restaurant_menu_item_station_routes_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.restaurant_kitchen_stations(id) ON DELETE CASCADE;


--
-- Name: restaurant_order_issues restaurant_order_issues_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_order_issues
    ADD CONSTRAINT restaurant_order_issues_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_order_issues restaurant_order_issues_escalated_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_order_issues
    ADD CONSTRAINT restaurant_order_issues_escalated_to_fkey FOREIGN KEY (escalated_to) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_order_issues restaurant_order_issues_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_order_issues
    ADD CONSTRAINT restaurant_order_issues_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.food_orders(id) ON DELETE CASCADE;


--
-- Name: restaurant_order_issues restaurant_order_issues_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_order_issues
    ADD CONSTRAINT restaurant_order_issues_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_order_issues restaurant_order_issues_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_order_issues
    ADD CONSTRAINT restaurant_order_issues_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_order_transfers restaurant_order_transfers_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_order_transfers
    ADD CONSTRAINT restaurant_order_transfers_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_order_transfers restaurant_order_transfers_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_order_transfers
    ADD CONSTRAINT restaurant_order_transfers_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.food_orders(id) ON DELETE CASCADE;


--
-- Name: restaurant_order_transfers restaurant_order_transfers_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_order_transfers
    ADD CONSTRAINT restaurant_order_transfers_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_order_transfers restaurant_order_transfers_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_order_transfers
    ADD CONSTRAINT restaurant_order_transfers_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_pay_run_carry_forwards restaurant_pay_run_carry_forwards_source_pay_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_carry_forwards
    ADD CONSTRAINT restaurant_pay_run_carry_forwards_source_pay_run_id_fkey FOREIGN KEY (source_pay_run_id) REFERENCES public.restaurant_pay_runs(id) ON DELETE CASCADE;


--
-- Name: restaurant_pay_run_carry_forwards restaurant_pay_run_carry_forwards_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_carry_forwards
    ADD CONSTRAINT restaurant_pay_run_carry_forwards_staff_user_id_fkey FOREIGN KEY (staff_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_run_carry_forwards restaurant_pay_run_carry_forwards_target_pay_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_carry_forwards
    ADD CONSTRAINT restaurant_pay_run_carry_forwards_target_pay_run_id_fkey FOREIGN KEY (target_pay_run_id) REFERENCES public.restaurant_pay_runs(id) ON DELETE CASCADE;


--
-- Name: restaurant_pay_run_consolidation_members restaurant_pay_run_consolidation_members_consolidation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidation_members
    ADD CONSTRAINT restaurant_pay_run_consolidation_members_consolidation_id_fkey FOREIGN KEY (consolidation_id) REFERENCES public.restaurant_pay_run_consolidations(id) ON DELETE CASCADE;


--
-- Name: restaurant_pay_run_consolidation_members restaurant_pay_run_consolidation_members_pay_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidation_members
    ADD CONSTRAINT restaurant_pay_run_consolidation_members_pay_run_id_fkey FOREIGN KEY (pay_run_id) REFERENCES public.restaurant_pay_runs(id) ON DELETE CASCADE;


--
-- Name: restaurant_pay_run_consolidation_members restaurant_pay_run_consolidation_members_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidation_members
    ADD CONSTRAINT restaurant_pay_run_consolidation_members_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_pay_run_consolidations restaurant_pay_run_consolidations_anchor_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidations
    ADD CONSTRAINT restaurant_pay_run_consolidations_anchor_restaurant_id_fkey FOREIGN KEY (anchor_restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_pay_run_consolidations restaurant_pay_run_consolidations_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidations
    ADD CONSTRAINT restaurant_pay_run_consolidations_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_run_consolidations restaurant_pay_run_consolidations_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidations
    ADD CONSTRAINT restaurant_pay_run_consolidations_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.restaurant_brands(id) ON DELETE CASCADE;


--
-- Name: restaurant_pay_run_consolidations restaurant_pay_run_consolidations_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidations
    ADD CONSTRAINT restaurant_pay_run_consolidations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_run_consolidations restaurant_pay_run_consolidations_finalized_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidations
    ADD CONSTRAINT restaurant_pay_run_consolidations_finalized_by_fkey FOREIGN KEY (finalized_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_run_consolidations restaurant_pay_run_consolidations_void_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidations
    ADD CONSTRAINT restaurant_pay_run_consolidations_void_approved_by_fkey FOREIGN KEY (void_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_run_consolidations restaurant_pay_run_consolidations_void_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidations
    ADD CONSTRAINT restaurant_pay_run_consolidations_void_requested_by_fkey FOREIGN KEY (void_requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_run_disbursements restaurant_pay_run_disbursements_pay_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_disbursements
    ADD CONSTRAINT restaurant_pay_run_disbursements_pay_run_id_fkey FOREIGN KEY (pay_run_id) REFERENCES public.restaurant_pay_runs(id) ON DELETE CASCADE;


--
-- Name: restaurant_pay_run_disbursements restaurant_pay_run_disbursements_pay_run_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_disbursements
    ADD CONSTRAINT restaurant_pay_run_disbursements_pay_run_line_id_fkey FOREIGN KEY (pay_run_line_id) REFERENCES public.restaurant_pay_run_lines(id) ON DELETE CASCADE;


--
-- Name: restaurant_pay_run_disbursements restaurant_pay_run_disbursements_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_disbursements
    ADD CONSTRAINT restaurant_pay_run_disbursements_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_run_disbursements restaurant_pay_run_disbursements_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_disbursements
    ADD CONSTRAINT restaurant_pay_run_disbursements_staff_user_id_fkey FOREIGN KEY (staff_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_run_disbursements restaurant_pay_run_disbursements_voided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_disbursements
    ADD CONSTRAINT restaurant_pay_run_disbursements_voided_by_fkey FOREIGN KEY (voided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_run_lines restaurant_pay_run_lines_carry_forward_source_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_lines
    ADD CONSTRAINT restaurant_pay_run_lines_carry_forward_source_run_id_fkey FOREIGN KEY (carry_forward_source_run_id) REFERENCES public.restaurant_pay_runs(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_run_lines restaurant_pay_run_lines_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_lines
    ADD CONSTRAINT restaurant_pay_run_lines_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_run_lines restaurant_pay_run_lines_pay_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_lines
    ADD CONSTRAINT restaurant_pay_run_lines_pay_run_id_fkey FOREIGN KEY (pay_run_id) REFERENCES public.restaurant_pay_runs(id) ON DELETE CASCADE;


--
-- Name: restaurant_pay_run_lines restaurant_pay_run_lines_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_lines
    ADD CONSTRAINT restaurant_pay_run_lines_staff_user_id_fkey FOREIGN KEY (staff_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_run_payout_links restaurant_pay_run_payout_links_linked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_payout_links
    ADD CONSTRAINT restaurant_pay_run_payout_links_linked_by_fkey FOREIGN KEY (linked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_run_payout_links restaurant_pay_run_payout_links_pay_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_payout_links
    ADD CONSTRAINT restaurant_pay_run_payout_links_pay_run_id_fkey FOREIGN KEY (pay_run_id) REFERENCES public.restaurant_pay_runs(id) ON DELETE CASCADE;


--
-- Name: restaurant_pay_run_payout_links restaurant_pay_run_payout_links_restaurant_payout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_payout_links
    ADD CONSTRAINT restaurant_pay_run_payout_links_restaurant_payout_id_fkey FOREIGN KEY (restaurant_payout_id) REFERENCES public.restaurant_payouts(id) ON DELETE RESTRICT;


--
-- Name: restaurant_pay_runs restaurant_pay_runs_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_runs
    ADD CONSTRAINT restaurant_pay_runs_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_runs restaurant_pay_runs_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_runs
    ADD CONSTRAINT restaurant_pay_runs_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_runs restaurant_pay_runs_finalized_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_runs
    ADD CONSTRAINT restaurant_pay_runs_finalized_by_fkey FOREIGN KEY (finalized_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_runs restaurant_pay_runs_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_runs
    ADD CONSTRAINT restaurant_pay_runs_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_pay_runs restaurant_pay_runs_unpay_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_runs
    ADD CONSTRAINT restaurant_pay_runs_unpay_requested_by_fkey FOREIGN KEY (unpay_requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_runs restaurant_pay_runs_unpay_requested_disbursement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_runs
    ADD CONSTRAINT restaurant_pay_runs_unpay_requested_disbursement_id_fkey FOREIGN KEY (unpay_requested_disbursement_id) REFERENCES public.restaurant_pay_run_disbursements(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_runs restaurant_pay_runs_void_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_runs
    ADD CONSTRAINT restaurant_pay_runs_void_approved_by_fkey FOREIGN KEY (void_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pay_runs restaurant_pay_runs_void_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_runs
    ADD CONSTRAINT restaurant_pay_runs_void_requested_by_fkey FOREIGN KEY (void_requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_payout_outbox restaurant_payout_outbox_payout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_payout_outbox
    ADD CONSTRAINT restaurant_payout_outbox_payout_id_fkey FOREIGN KEY (payout_id) REFERENCES public.restaurant_payouts(id) ON DELETE RESTRICT;


--
-- Name: restaurant_payouts restaurant_payouts_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_payouts
    ADD CONSTRAINT restaurant_payouts_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: restaurant_payouts restaurant_payouts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_payouts
    ADD CONSTRAINT restaurant_payouts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE RESTRICT;


--
-- Name: restaurant_payouts restaurant_payouts_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_payouts
    ADD CONSTRAINT restaurant_payouts_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_approvals restaurant_pos_approvals_approver_staff_pin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_approvals
    ADD CONSTRAINT restaurant_pos_approvals_approver_staff_pin_id_fkey FOREIGN KEY (approver_staff_pin_id) REFERENCES public.restaurant_staff_pins(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_approvals restaurant_pos_approvals_approver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_approvals
    ADD CONSTRAINT restaurant_pos_approvals_approver_user_id_fkey FOREIGN KEY (approver_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_approvals restaurant_pos_approvals_drawer_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_approvals
    ADD CONSTRAINT restaurant_pos_approvals_drawer_event_id_fkey FOREIGN KEY (drawer_event_id) REFERENCES public.restaurant_pos_drawer_events(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_approvals restaurant_pos_approvals_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_approvals
    ADD CONSTRAINT restaurant_pos_approvals_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_approvals restaurant_pos_approvals_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_approvals
    ADD CONSTRAINT restaurant_pos_approvals_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.restaurant_pos_payments(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_approvals restaurant_pos_approvals_requester_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_approvals
    ADD CONSTRAINT restaurant_pos_approvals_requester_staff_user_id_fkey FOREIGN KEY (requester_staff_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_approvals restaurant_pos_approvals_requester_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_approvals
    ADD CONSTRAINT restaurant_pos_approvals_requester_user_id_fkey FOREIGN KEY (requester_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_approvals restaurant_pos_approvals_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_approvals
    ADD CONSTRAINT restaurant_pos_approvals_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_pos_approvals restaurant_pos_approvals_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_approvals
    ADD CONSTRAINT restaurant_pos_approvals_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_pos_approvals restaurant_pos_approvals_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_approvals
    ADD CONSTRAINT restaurant_pos_approvals_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.restaurant_pos_shifts(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_drawer_events restaurant_pos_drawer_events_acting_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_drawer_events
    ADD CONSTRAINT restaurant_pos_drawer_events_acting_staff_user_id_fkey FOREIGN KEY (acting_staff_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_drawer_events restaurant_pos_drawer_events_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_drawer_events
    ADD CONSTRAINT restaurant_pos_drawer_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_drawer_events restaurant_pos_drawer_events_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_drawer_events
    ADD CONSTRAINT restaurant_pos_drawer_events_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_pos_drawer_events restaurant_pos_drawer_events_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_drawer_events
    ADD CONSTRAINT restaurant_pos_drawer_events_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_pos_drawer_events restaurant_pos_drawer_events_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_drawer_events
    ADD CONSTRAINT restaurant_pos_drawer_events_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.restaurant_pos_shifts(id) ON DELETE CASCADE;


--
-- Name: restaurant_pos_payments restaurant_pos_payments_acting_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_payments
    ADD CONSTRAINT restaurant_pos_payments_acting_staff_user_id_fkey FOREIGN KEY (acting_staff_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_payments restaurant_pos_payments_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_payments
    ADD CONSTRAINT restaurant_pos_payments_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_payments restaurant_pos_payments_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_payments
    ADD CONSTRAINT restaurant_pos_payments_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE CASCADE;


--
-- Name: restaurant_pos_payments restaurant_pos_payments_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_payments
    ADD CONSTRAINT restaurant_pos_payments_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_payments restaurant_pos_payments_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_payments
    ADD CONSTRAINT restaurant_pos_payments_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_pos_payments restaurant_pos_payments_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_payments
    ADD CONSTRAINT restaurant_pos_payments_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_pos_payments restaurant_pos_payments_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_payments
    ADD CONSTRAINT restaurant_pos_payments_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.restaurant_pos_shifts(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_pending_operations restaurant_pos_pending_operations_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_pending_operations
    ADD CONSTRAINT restaurant_pos_pending_operations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_pending_operations restaurant_pos_pending_operations_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_pending_operations
    ADD CONSTRAINT restaurant_pos_pending_operations_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.restaurant_app_devices(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_pending_operations restaurant_pos_pending_operations_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_pending_operations
    ADD CONSTRAINT restaurant_pos_pending_operations_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_pos_pending_operations restaurant_pos_pending_operations_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_pending_operations
    ADD CONSTRAINT restaurant_pos_pending_operations_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_pos_receipt_events restaurant_pos_receipt_events_acting_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_receipt_events
    ADD CONSTRAINT restaurant_pos_receipt_events_acting_staff_user_id_fkey FOREIGN KEY (acting_staff_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_receipt_events restaurant_pos_receipt_events_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_receipt_events
    ADD CONSTRAINT restaurant_pos_receipt_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_receipt_events restaurant_pos_receipt_events_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_receipt_events
    ADD CONSTRAINT restaurant_pos_receipt_events_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE CASCADE;


--
-- Name: restaurant_pos_receipt_events restaurant_pos_receipt_events_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_receipt_events
    ADD CONSTRAINT restaurant_pos_receipt_events_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_pos_receipt_events restaurant_pos_receipt_events_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_receipt_events
    ADD CONSTRAINT restaurant_pos_receipt_events_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_pos_shifts restaurant_pos_shifts_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_shifts
    ADD CONSTRAINT restaurant_pos_shifts_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_pos_shifts restaurant_pos_shifts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_shifts
    ADD CONSTRAINT restaurant_pos_shifts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_pos_shifts restaurant_pos_shifts_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_shifts
    ADD CONSTRAINT restaurant_pos_shifts_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_pos_shifts restaurant_pos_shifts_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_shifts
    ADD CONSTRAINT restaurant_pos_shifts_staff_user_id_fkey FOREIGN KEY (staff_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_printer_jobs restaurant_printer_jobs_claimed_by_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_jobs
    ADD CONSTRAINT restaurant_printer_jobs_claimed_by_device_id_fkey FOREIGN KEY (claimed_by_device_id) REFERENCES public.restaurant_app_devices(id) ON DELETE SET NULL;


--
-- Name: restaurant_printer_jobs restaurant_printer_jobs_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_jobs
    ADD CONSTRAINT restaurant_printer_jobs_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_printer_jobs restaurant_printer_jobs_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_jobs
    ADD CONSTRAINT restaurant_printer_jobs_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE CASCADE;


--
-- Name: restaurant_printer_jobs restaurant_printer_jobs_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_jobs
    ADD CONSTRAINT restaurant_printer_jobs_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_printer_jobs restaurant_printer_jobs_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_jobs
    ADD CONSTRAINT restaurant_printer_jobs_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_printer_jobs restaurant_printer_jobs_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_jobs
    ADD CONSTRAINT restaurant_printer_jobs_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_printer_jobs restaurant_printer_jobs_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_jobs
    ADD CONSTRAINT restaurant_printer_jobs_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.restaurant_kitchen_stations(id) ON DELETE SET NULL;


--
-- Name: restaurant_printer_settings restaurant_printer_settings_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_settings
    ADD CONSTRAINT restaurant_printer_settings_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE CASCADE;


--
-- Name: restaurant_printer_settings restaurant_printer_settings_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_settings
    ADD CONSTRAINT restaurant_printer_settings_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_printer_settings restaurant_printer_settings_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_settings
    ADD CONSTRAINT restaurant_printer_settings_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_punch_closeout_notices restaurant_punch_closeout_notices_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_punch_closeout_notices
    ADD CONSTRAINT restaurant_punch_closeout_notices_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: restaurant_punch_closeout_notices restaurant_punch_closeout_notices_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_punch_closeout_notices
    ADD CONSTRAINT restaurant_punch_closeout_notices_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES public.business_time_entries(id) ON DELETE CASCADE;


--
-- Name: restaurant_punch_closeout_notices restaurant_punch_closeout_notices_manager_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_punch_closeout_notices
    ADD CONSTRAINT restaurant_punch_closeout_notices_manager_user_id_fkey FOREIGN KEY (manager_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_regions restaurant_regions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_regions
    ADD CONSTRAINT restaurant_regions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_regions restaurant_regions_parent_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_regions
    ADD CONSTRAINT restaurant_regions_parent_fk FOREIGN KEY (restaurant_id, parent_region_id) REFERENCES public.restaurant_regions(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_regions restaurant_regions_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_regions
    ADD CONSTRAINT restaurant_regions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_regions restaurant_regions_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_regions
    ADD CONSTRAINT restaurant_regions_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_reservations restaurant_reservations_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_reservations
    ADD CONSTRAINT restaurant_reservations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_reservations restaurant_reservations_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_reservations
    ADD CONSTRAINT restaurant_reservations_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_reservations restaurant_reservations_restaurant_id_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_reservations
    ADD CONSTRAINT restaurant_reservations_restaurant_id_location_id_fkey FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE CASCADE;


--
-- Name: restaurant_reservations restaurant_reservations_restaurant_id_table_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_reservations
    ADD CONSTRAINT restaurant_reservations_restaurant_id_table_id_fkey FOREIGN KEY (restaurant_id, table_id) REFERENCES public.restaurant_tables(restaurant_id, id) ON DELETE SET NULL;


--
-- Name: restaurant_reservations restaurant_reservations_table_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_reservations
    ADD CONSTRAINT restaurant_reservations_table_id_fkey FOREIGN KEY (table_id) REFERENCES public.restaurant_tables(id) ON DELETE SET NULL;


--
-- Name: restaurant_retention_policies restaurant_retention_policies_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_retention_policies
    ADD CONSTRAINT restaurant_retention_policies_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_retention_policies restaurant_retention_policies_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_retention_policies
    ADD CONSTRAINT restaurant_retention_policies_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_retention_policies restaurant_retention_policies_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_retention_policies
    ADD CONSTRAINT restaurant_retention_policies_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_bond_reservations restaurant_runner_bond_reservations_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_bond_reservations
    ADD CONSTRAINT restaurant_runner_bond_reservations_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_bond_reservations restaurant_runner_bond_reservations_runner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_bond_reservations
    ADD CONSTRAINT restaurant_runner_bond_reservations_runner_user_id_fkey FOREIGN KEY (runner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_bond_reservations restaurant_runner_bond_reservations_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_bond_reservations
    ADD CONSTRAINT restaurant_runner_bond_reservations_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_runner_tasks(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_bond_slash_requests restaurant_runner_bond_slash_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_bond_slash_requests
    ADD CONSTRAINT restaurant_runner_bond_slash_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_bond_slash_requests restaurant_runner_bond_slash_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_bond_slash_requests
    ADD CONSTRAINT restaurant_runner_bond_slash_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_bond_slash_requests restaurant_runner_bond_slash_requests_reservation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_bond_slash_requests
    ADD CONSTRAINT restaurant_runner_bond_slash_requests_reservation_id_fkey FOREIGN KEY (reservation_id) REFERENCES public.restaurant_runner_bond_reservations(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_bond_slash_requests restaurant_runner_bond_slash_requests_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_bond_slash_requests
    ADD CONSTRAINT restaurant_runner_bond_slash_requests_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_bond_slash_requests restaurant_runner_bond_slash_requests_runner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_bond_slash_requests
    ADD CONSTRAINT restaurant_runner_bond_slash_requests_runner_user_id_fkey FOREIGN KEY (runner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_cash_ledger_events restaurant_runner_cash_ledger_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_cash_ledger_events
    ADD CONSTRAINT restaurant_runner_cash_ledger_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_cash_ledger_events restaurant_runner_cash_ledger_events_corrects_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_cash_ledger_events
    ADD CONSTRAINT restaurant_runner_cash_ledger_events_corrects_event_id_fkey FOREIGN KEY (corrects_event_id) REFERENCES public.restaurant_runner_cash_ledger_events(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_cash_ledger_events restaurant_runner_cash_ledger_events_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_cash_ledger_events
    ADD CONSTRAINT restaurant_runner_cash_ledger_events_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_cash_ledger_events restaurant_runner_cash_ledger_events_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_cash_ledger_events
    ADD CONSTRAINT restaurant_runner_cash_ledger_events_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_cash_ledger_events restaurant_runner_cash_ledger_events_runner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_cash_ledger_events
    ADD CONSTRAINT restaurant_runner_cash_ledger_events_runner_user_id_fkey FOREIGN KEY (runner_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_cash_ledger_events restaurant_runner_cash_ledger_events_settlement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_cash_ledger_events
    ADD CONSTRAINT restaurant_runner_cash_ledger_events_settlement_id_fkey FOREIGN KEY (settlement_id) REFERENCES public.restaurant_runner_settlements(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_cash_ledger_events restaurant_runner_cash_ledger_events_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_cash_ledger_events
    ADD CONSTRAINT restaurant_runner_cash_ledger_events_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_runner_tasks(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_contact_rules restaurant_runner_contact_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_contact_rules
    ADD CONSTRAINT restaurant_runner_contact_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_contact_rules restaurant_runner_contact_rules_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_contact_rules
    ADD CONSTRAINT restaurant_runner_contact_rules_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_devices restaurant_runner_devices_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_devices
    ADD CONSTRAINT restaurant_runner_devices_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_devices restaurant_runner_devices_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_devices
    ADD CONSTRAINT restaurant_runner_devices_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_devices restaurant_runner_devices_runner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_devices
    ADD CONSTRAINT restaurant_runner_devices_runner_user_id_fkey FOREIGN KEY (runner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_dispatch_events restaurant_runner_dispatch_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_dispatch_events
    ADD CONSTRAINT restaurant_runner_dispatch_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_dispatch_events restaurant_runner_dispatch_events_from_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_dispatch_events
    ADD CONSTRAINT restaurant_runner_dispatch_events_from_assigned_to_fkey FOREIGN KEY (from_assigned_to) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_dispatch_events restaurant_runner_dispatch_events_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_dispatch_events
    ADD CONSTRAINT restaurant_runner_dispatch_events_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_dispatch_events restaurant_runner_dispatch_events_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_dispatch_events
    ADD CONSTRAINT restaurant_runner_dispatch_events_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_runner_tasks(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_dispatch_events restaurant_runner_dispatch_events_to_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_dispatch_events
    ADD CONSTRAINT restaurant_runner_dispatch_events_to_assigned_to_fkey FOREIGN KEY (to_assigned_to) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_independent_profiles restaurant_runner_independent_profiles_invited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_independent_profiles
    ADD CONSTRAINT restaurant_runner_independent_profiles_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_independent_profiles restaurant_runner_independent_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_independent_profiles
    ADD CONSTRAINT restaurant_runner_independent_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_independent_profiles restaurant_runner_independent_profiles_vehicle_verified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_independent_profiles
    ADD CONSTRAINT restaurant_runner_independent_profiles_vehicle_verified_by_fkey FOREIGN KEY (vehicle_verified_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_independent_store_optins restaurant_runner_independent_store_optins_invited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_independent_store_optins
    ADD CONSTRAINT restaurant_runner_independent_store_optins_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_independent_store_optins restaurant_runner_independent_store_optins_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_independent_store_optins
    ADD CONSTRAINT restaurant_runner_independent_store_optins_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_independent_store_optins restaurant_runner_independent_store_optins_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_independent_store_optins
    ADD CONSTRAINT restaurant_runner_independent_store_optins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_independent_store_settings restaurant_runner_independent_store_settings_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_independent_store_settings
    ADD CONSTRAINT restaurant_runner_independent_store_settings_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_independent_store_settings restaurant_runner_independent_store_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_independent_store_settings
    ADD CONSTRAINT restaurant_runner_independent_store_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_issue_reports restaurant_runner_issue_reports_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_issue_reports
    ADD CONSTRAINT restaurant_runner_issue_reports_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_issue_reports restaurant_runner_issue_reports_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_issue_reports
    ADD CONSTRAINT restaurant_runner_issue_reports_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_issue_reports restaurant_runner_issue_reports_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_issue_reports
    ADD CONSTRAINT restaurant_runner_issue_reports_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_issue_reports restaurant_runner_issue_reports_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_issue_reports
    ADD CONSTRAINT restaurant_runner_issue_reports_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_issue_reports restaurant_runner_issue_reports_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_issue_reports
    ADD CONSTRAINT restaurant_runner_issue_reports_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_runner_tasks(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_location_pings restaurant_runner_location_pings_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_location_pings
    ADD CONSTRAINT restaurant_runner_location_pings_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_location_pings restaurant_runner_location_pings_runner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_location_pings
    ADD CONSTRAINT restaurant_runner_location_pings_runner_user_id_fkey FOREIGN KEY (runner_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_location_pings restaurant_runner_location_pings_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_location_pings
    ADD CONSTRAINT restaurant_runner_location_pings_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_runner_tasks(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_offline_conflict_resolutions restaurant_runner_offline_conflict_resolutio_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_offline_conflict_resolutions
    ADD CONSTRAINT restaurant_runner_offline_conflict_resolutio_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_offline_conflict_resolutions restaurant_runner_offline_conflict_resolutions_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_offline_conflict_resolutions
    ADD CONSTRAINT restaurant_runner_offline_conflict_resolutions_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.restaurant_runner_offline_events(event_id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_offline_conflict_resolutions restaurant_runner_offline_conflict_resolutions_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_offline_conflict_resolutions
    ADD CONSTRAINT restaurant_runner_offline_conflict_resolutions_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_offline_events restaurant_runner_offline_events_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_offline_events
    ADD CONSTRAINT restaurant_runner_offline_events_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.restaurant_runner_devices(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_offline_events restaurant_runner_offline_events_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_offline_events
    ADD CONSTRAINT restaurant_runner_offline_events_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_offline_events restaurant_runner_offline_events_runner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_offline_events
    ADD CONSTRAINT restaurant_runner_offline_events_runner_user_id_fkey FOREIGN KEY (runner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_offline_events restaurant_runner_offline_events_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_offline_events
    ADD CONSTRAINT restaurant_runner_offline_events_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_runner_tasks(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_payment_notes restaurant_runner_payment_notes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_payment_notes
    ADD CONSTRAINT restaurant_runner_payment_notes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_payment_notes restaurant_runner_payment_notes_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_payment_notes
    ADD CONSTRAINT restaurant_runner_payment_notes_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_payment_notes restaurant_runner_payment_notes_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_payment_notes
    ADD CONSTRAINT restaurant_runner_payment_notes_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_runner_tasks(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_presence restaurant_runner_presence_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_presence
    ADD CONSTRAINT restaurant_runner_presence_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_presence restaurant_runner_presence_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_presence
    ADD CONSTRAINT restaurant_runner_presence_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_presence restaurant_runner_presence_runner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_presence
    ADD CONSTRAINT restaurant_runner_presence_runner_user_id_fkey FOREIGN KEY (runner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_proofs restaurant_runner_proofs_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_proofs
    ADD CONSTRAINT restaurant_runner_proofs_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_proofs restaurant_runner_proofs_dispute_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_proofs
    ADD CONSTRAINT restaurant_runner_proofs_dispute_resolved_by_fkey FOREIGN KEY (dispute_resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_proofs restaurant_runner_proofs_disputed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_proofs
    ADD CONSTRAINT restaurant_runner_proofs_disputed_by_fkey FOREIGN KEY (disputed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_proofs restaurant_runner_proofs_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_proofs
    ADD CONSTRAINT restaurant_runner_proofs_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_proofs restaurant_runner_proofs_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_proofs
    ADD CONSTRAINT restaurant_runner_proofs_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_runner_tasks(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_settlement_events restaurant_runner_settlement_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlement_events
    ADD CONSTRAINT restaurant_runner_settlement_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_settlement_events restaurant_runner_settlement_events_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlement_events
    ADD CONSTRAINT restaurant_runner_settlement_events_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_settlement_events restaurant_runner_settlement_events_runner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlement_events
    ADD CONSTRAINT restaurant_runner_settlement_events_runner_user_id_fkey FOREIGN KEY (runner_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_settlement_events restaurant_runner_settlement_events_settlement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlement_events
    ADD CONSTRAINT restaurant_runner_settlement_events_settlement_id_fkey FOREIGN KEY (settlement_id) REFERENCES public.restaurant_runner_settlements(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_settlement_events restaurant_runner_settlement_events_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlement_events
    ADD CONSTRAINT restaurant_runner_settlement_events_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_runner_tasks(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_settlements restaurant_runner_settlements_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlements
    ADD CONSTRAINT restaurant_runner_settlements_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_settlements restaurant_runner_settlements_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlements
    ADD CONSTRAINT restaurant_runner_settlements_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_settlements restaurant_runner_settlements_paid_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlements
    ADD CONSTRAINT restaurant_runner_settlements_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_settlements restaurant_runner_settlements_remitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlements
    ADD CONSTRAINT restaurant_runner_settlements_remitted_by_fkey FOREIGN KEY (remitted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_settlements restaurant_runner_settlements_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlements
    ADD CONSTRAINT restaurant_runner_settlements_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_settlements restaurant_runner_settlements_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlements
    ADD CONSTRAINT restaurant_runner_settlements_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_runner_settlements restaurant_runner_settlements_reversed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlements
    ADD CONSTRAINT restaurant_runner_settlements_reversed_by_fkey FOREIGN KEY (reversed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_settlements restaurant_runner_settlements_runner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlements
    ADD CONSTRAINT restaurant_runner_settlements_runner_user_id_fkey FOREIGN KEY (runner_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_settlements restaurant_runner_settlements_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlements
    ADD CONSTRAINT restaurant_runner_settlements_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_runner_tasks(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_task_declines restaurant_runner_task_declines_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_task_declines
    ADD CONSTRAINT restaurant_runner_task_declines_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_task_declines restaurant_runner_task_declines_runner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_task_declines
    ADD CONSTRAINT restaurant_runner_task_declines_runner_user_id_fkey FOREIGN KEY (runner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_task_declines restaurant_runner_task_declines_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_task_declines
    ADD CONSTRAINT restaurant_runner_task_declines_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_runner_tasks(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_tasks restaurant_runner_tasks_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_tasks
    ADD CONSTRAINT restaurant_runner_tasks_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_tasks restaurant_runner_tasks_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_tasks
    ADD CONSTRAINT restaurant_runner_tasks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_tasks restaurant_runner_tasks_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_tasks
    ADD CONSTRAINT restaurant_runner_tasks_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_tasks restaurant_runner_tasks_proof_code_issued_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_tasks
    ADD CONSTRAINT restaurant_runner_tasks_proof_code_issued_by_fkey FOREIGN KEY (proof_code_issued_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_runner_tasks restaurant_runner_tasks_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_tasks
    ADD CONSTRAINT restaurant_runner_tasks_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_runner_tasks restaurant_runner_tasks_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_tasks
    ADD CONSTRAINT restaurant_runner_tasks_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_schedule_versions restaurant_schedule_versions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_schedule_versions
    ADD CONSTRAINT restaurant_schedule_versions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: restaurant_schedule_versions restaurant_schedule_versions_published_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_schedule_versions
    ADD CONSTRAINT restaurant_schedule_versions_published_by_fkey FOREIGN KEY (published_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_schedule_versions restaurant_schedule_versions_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_schedule_versions
    ADD CONSTRAINT restaurant_schedule_versions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE SET NULL;


--
-- Name: restaurant_scheduled_menu_changes restaurant_scheduled_menu_changes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_menu_changes
    ADD CONSTRAINT restaurant_scheduled_menu_changes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_scheduled_menu_changes restaurant_scheduled_menu_changes_menu_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_menu_changes
    ADD CONSTRAINT restaurant_scheduled_menu_changes_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES public.food_menu_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_scheduled_menu_changes restaurant_scheduled_menu_changes_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_menu_changes
    ADD CONSTRAINT restaurant_scheduled_menu_changes_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_scheduled_report_deliveries restaurant_scheduled_report_deliveries_scheduled_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_report_deliveries
    ADD CONSTRAINT restaurant_scheduled_report_deliveries_scheduled_report_id_fkey FOREIGN KEY (scheduled_report_id) REFERENCES public.restaurant_scheduled_reports(id) ON DELETE CASCADE;


--
-- Name: restaurant_scheduled_report_recipient_deliveries restaurant_scheduled_report_recipient_deliveri_delivery_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_report_recipient_deliveries
    ADD CONSTRAINT restaurant_scheduled_report_recipient_deliveri_delivery_id_fkey FOREIGN KEY (delivery_id) REFERENCES public.restaurant_scheduled_report_deliveries(id) ON DELETE CASCADE;


--
-- Name: restaurant_scheduled_reports restaurant_scheduled_reports_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_reports
    ADD CONSTRAINT restaurant_scheduled_reports_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.restaurant_brands(id) ON DELETE CASCADE;


--
-- Name: restaurant_scheduled_reports restaurant_scheduled_reports_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_reports
    ADD CONSTRAINT restaurant_scheduled_reports_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_scheduled_reports restaurant_scheduled_reports_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_reports
    ADD CONSTRAINT restaurant_scheduled_reports_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_scheduled_reports restaurant_scheduled_reports_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_reports
    ADD CONSTRAINT restaurant_scheduled_reports_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_screen_events restaurant_screen_events_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_screen_events
    ADD CONSTRAINT restaurant_screen_events_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_screen_streams restaurant_screen_streams_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_screen_streams
    ADD CONSTRAINT restaurant_screen_streams_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_screen_tickets restaurant_screen_tickets_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_screen_tickets
    ADD CONSTRAINT restaurant_screen_tickets_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: restaurant_screen_tickets restaurant_screen_tickets_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_screen_tickets
    ADD CONSTRAINT restaurant_screen_tickets_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.restaurant_app_devices(id);


--
-- Name: restaurant_screen_tickets restaurant_screen_tickets_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_screen_tickets
    ADD CONSTRAINT restaurant_screen_tickets_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id);


--
-- Name: restaurant_screen_tickets restaurant_screen_tickets_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_screen_tickets
    ADD CONSTRAINT restaurant_screen_tickets_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.food_orders(id);


--
-- Name: restaurant_screen_tickets restaurant_screen_tickets_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_screen_tickets
    ADD CONSTRAINT restaurant_screen_tickets_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id);


--
-- Name: restaurant_screen_tickets restaurant_screen_tickets_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_screen_tickets
    ADD CONSTRAINT restaurant_screen_tickets_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_shift_checkins restaurant_shift_checkins_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_checkins
    ADD CONSTRAINT restaurant_shift_checkins_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_shift_checkins restaurant_shift_checkins_station_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_checkins
    ADD CONSTRAINT restaurant_shift_checkins_station_assigned_by_fkey FOREIGN KEY (station_assigned_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_shift_checkins restaurant_shift_checkins_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_checkins
    ADD CONSTRAINT restaurant_shift_checkins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_shift_ledger_disputes restaurant_shift_ledger_disputes_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_ledger_disputes
    ADD CONSTRAINT restaurant_shift_ledger_disputes_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: restaurant_shift_ledger_disputes restaurant_shift_ledger_disputes_employee_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_ledger_disputes
    ADD CONSTRAINT restaurant_shift_ledger_disputes_employee_user_id_fkey FOREIGN KEY (employee_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_shift_ledger_disputes restaurant_shift_ledger_disputes_ledger_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_ledger_disputes
    ADD CONSTRAINT restaurant_shift_ledger_disputes_ledger_event_id_fkey FOREIGN KEY (ledger_event_id) REFERENCES public.restaurant_shift_ledger_events(id) ON DELETE CASCADE;


--
-- Name: restaurant_shift_ledger_disputes restaurant_shift_ledger_disputes_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_ledger_disputes
    ADD CONSTRAINT restaurant_shift_ledger_disputes_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_shift_ledger_events restaurant_shift_ledger_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_ledger_events
    ADD CONSTRAINT restaurant_shift_ledger_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_shift_ledger_events restaurant_shift_ledger_events_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_ledger_events
    ADD CONSTRAINT restaurant_shift_ledger_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: restaurant_shift_ledger_events restaurant_shift_ledger_events_employee_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_ledger_events
    ADD CONSTRAINT restaurant_shift_ledger_events_employee_user_id_fkey FOREIGN KEY (employee_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_sop_acknowledgements restaurant_sop_acknowledgements_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_sop_acknowledgements
    ADD CONSTRAINT restaurant_sop_acknowledgements_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_sop_acknowledgements restaurant_sop_acknowledgements_sop_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_sop_acknowledgements
    ADD CONSTRAINT restaurant_sop_acknowledgements_sop_id_fkey FOREIGN KEY (sop_id) REFERENCES public.restaurant_sops(id) ON DELETE CASCADE;


--
-- Name: restaurant_sop_acknowledgements restaurant_sop_acknowledgements_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_sop_acknowledgements
    ADD CONSTRAINT restaurant_sop_acknowledgements_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_sop_versions restaurant_sop_versions_sop_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_sop_versions
    ADD CONSTRAINT restaurant_sop_versions_sop_id_fkey FOREIGN KEY (sop_id) REFERENCES public.restaurant_sops(id) ON DELETE RESTRICT;


--
-- Name: restaurant_sops restaurant_sops_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_sops
    ADD CONSTRAINT restaurant_sops_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_sops restaurant_sops_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_sops
    ADD CONSTRAINT restaurant_sops_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_staff_documents restaurant_staff_documents_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_documents
    ADD CONSTRAINT restaurant_staff_documents_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_staff_documents restaurant_staff_documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_documents
    ADD CONSTRAINT restaurant_staff_documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_staff_documents restaurant_staff_documents_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_documents
    ADD CONSTRAINT restaurant_staff_documents_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_staff_documents restaurant_staff_documents_verified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_documents
    ADD CONSTRAINT restaurant_staff_documents_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_staff_pin_attempts restaurant_staff_pin_attempts_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_pin_attempts
    ADD CONSTRAINT restaurant_staff_pin_attempts_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.restaurant_app_devices(id) ON DELETE SET NULL;


--
-- Name: restaurant_staff_pin_attempts restaurant_staff_pin_attempts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_pin_attempts
    ADD CONSTRAINT restaurant_staff_pin_attempts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_staff_pin_attempts restaurant_staff_pin_attempts_staff_pin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_pin_attempts
    ADD CONSTRAINT restaurant_staff_pin_attempts_staff_pin_id_fkey FOREIGN KEY (staff_pin_id) REFERENCES public.restaurant_staff_pins(id) ON DELETE SET NULL;


--
-- Name: restaurant_staff_pins restaurant_staff_pins_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_pins
    ADD CONSTRAINT restaurant_staff_pins_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_staff_pins restaurant_staff_pins_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_pins
    ADD CONSTRAINT restaurant_staff_pins_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_staff_pins restaurant_staff_pins_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_pins
    ADD CONSTRAINT restaurant_staff_pins_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_staff_pins restaurant_staff_pins_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_pins
    ADD CONSTRAINT restaurant_staff_pins_staff_user_id_fkey FOREIGN KEY (staff_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_staff_sessions restaurant_staff_sessions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_sessions
    ADD CONSTRAINT restaurant_staff_sessions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_staff_sessions restaurant_staff_sessions_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_sessions
    ADD CONSTRAINT restaurant_staff_sessions_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.restaurant_app_devices(id) ON DELETE SET NULL;


--
-- Name: restaurant_staff_sessions restaurant_staff_sessions_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_sessions
    ADD CONSTRAINT restaurant_staff_sessions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_staff_sessions restaurant_staff_sessions_staff_pin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_sessions
    ADD CONSTRAINT restaurant_staff_sessions_staff_pin_id_fkey FOREIGN KEY (staff_pin_id) REFERENCES public.restaurant_staff_pins(id) ON DELETE CASCADE;


--
-- Name: restaurant_staff_sessions restaurant_staff_sessions_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_sessions
    ADD CONSTRAINT restaurant_staff_sessions_staff_user_id_fkey FOREIGN KEY (staff_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_stock_notices restaurant_stock_notices_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_stock_notices
    ADD CONSTRAINT restaurant_stock_notices_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_stock_notices restaurant_stock_notices_menu_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_stock_notices
    ADD CONSTRAINT restaurant_stock_notices_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES public.food_menu_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_stock_notices restaurant_stock_notices_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_stock_notices
    ADD CONSTRAINT restaurant_stock_notices_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_stock_notices restaurant_stock_notices_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_stock_notices
    ADD CONSTRAINT restaurant_stock_notices_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_store_forward_settings restaurant_store_forward_settings_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_store_forward_settings
    ADD CONSTRAINT restaurant_store_forward_settings_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE CASCADE;


--
-- Name: restaurant_store_forward_settings restaurant_store_forward_settings_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_store_forward_settings
    ADD CONSTRAINT restaurant_store_forward_settings_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE CASCADE;


--
-- Name: restaurant_store_forward_settings restaurant_store_forward_settings_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_store_forward_settings
    ADD CONSTRAINT restaurant_store_forward_settings_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_store_forward_settings restaurant_store_forward_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_store_forward_settings
    ADD CONSTRAINT restaurant_store_forward_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_store_menu_overrides restaurant_store_menu_overrides_restaurant_id_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_store_menu_overrides
    ADD CONSTRAINT restaurant_store_menu_overrides_restaurant_id_location_id_fkey FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE CASCADE;


--
-- Name: restaurant_store_menu_overrides restaurant_store_menu_overrides_restaurant_id_menu_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_store_menu_overrides
    ADD CONSTRAINT restaurant_store_menu_overrides_restaurant_id_menu_item_id_fkey FOREIGN KEY (restaurant_id, menu_item_id) REFERENCES public.food_menu_items(restaurant_id, id) ON DELETE CASCADE;


--
-- Name: restaurant_store_menu_overrides restaurant_store_menu_overrides_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_store_menu_overrides
    ADD CONSTRAINT restaurant_store_menu_overrides_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_case_assignments restaurant_support_case_assignme_assigned_to_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_assignments
    ADD CONSTRAINT restaurant_support_case_assignme_assigned_to_restaurant_id_fkey FOREIGN KEY (assigned_to_restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_case_assignments restaurant_support_case_assignments_assigned_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_assignments
    ADD CONSTRAINT restaurant_support_case_assignments_assigned_by_user_id_fkey FOREIGN KEY (assigned_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_case_assignments restaurant_support_case_assignments_assigned_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_assignments
    ADD CONSTRAINT restaurant_support_case_assignments_assigned_to_user_id_fkey FOREIGN KEY (assigned_to_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_case_assignments restaurant_support_case_assignments_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_assignments
    ADD CONSTRAINT restaurant_support_case_assignments_case_id_fkey FOREIGN KEY (case_id) REFERENCES public.restaurant_support_cases(id) ON DELETE CASCADE;


--
-- Name: restaurant_support_case_attachments restaurant_support_case_attachments_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_attachments
    ADD CONSTRAINT restaurant_support_case_attachments_case_id_fkey FOREIGN KEY (case_id) REFERENCES public.restaurant_support_cases(id) ON DELETE CASCADE;


--
-- Name: restaurant_support_case_attachments restaurant_support_case_attachments_uploaded_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_attachments
    ADD CONSTRAINT restaurant_support_case_attachments_uploaded_by_user_id_fkey FOREIGN KEY (uploaded_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_case_events restaurant_support_case_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_events
    ADD CONSTRAINT restaurant_support_case_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_case_events restaurant_support_case_events_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_events
    ADD CONSTRAINT restaurant_support_case_events_case_id_fkey FOREIGN KEY (case_id) REFERENCES public.restaurant_support_cases(id) ON DELETE CASCADE;


--
-- Name: restaurant_support_case_messages restaurant_support_case_messages_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_messages
    ADD CONSTRAINT restaurant_support_case_messages_case_id_fkey FOREIGN KEY (case_id) REFERENCES public.restaurant_support_cases(id) ON DELETE CASCADE;


--
-- Name: restaurant_support_case_messages restaurant_support_case_messages_sender_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_messages
    ADD CONSTRAINT restaurant_support_case_messages_sender_user_id_fkey FOREIGN KEY (sender_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_cases restaurant_support_cases_assigned_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_cases
    ADD CONSTRAINT restaurant_support_cases_assigned_to_user_id_fkey FOREIGN KEY (assigned_to_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_cases restaurant_support_cases_customer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_cases
    ADD CONSTRAINT restaurant_support_cases_customer_user_id_fkey FOREIGN KEY (customer_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_cases restaurant_support_cases_delivery_runner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_cases
    ADD CONSTRAINT restaurant_support_cases_delivery_runner_id_fkey FOREIGN KEY (delivery_runner_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_cases restaurant_support_cases_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_cases
    ADD CONSTRAINT restaurant_support_cases_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_cases restaurant_support_cases_owner_oxsteed_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_cases
    ADD CONSTRAINT restaurant_support_cases_owner_oxsteed_user_id_fkey FOREIGN KEY (owner_oxsteed_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_cases restaurant_support_cases_owner_restaurant_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_cases
    ADD CONSTRAINT restaurant_support_cases_owner_restaurant_user_id_fkey FOREIGN KEY (owner_restaurant_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_cases restaurant_support_cases_refund_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_cases
    ADD CONSTRAINT restaurant_support_cases_refund_approved_by_fkey FOREIGN KEY (refund_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_cases restaurant_support_cases_replacement_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_cases
    ADD CONSTRAINT restaurant_support_cases_replacement_order_id_fkey FOREIGN KEY (replacement_order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_cases restaurant_support_cases_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_cases
    ADD CONSTRAINT restaurant_support_cases_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE RESTRICT;


--
-- Name: restaurant_support_notification_events restaurant_support_notification_events_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_notification_events
    ADD CONSTRAINT restaurant_support_notification_events_case_id_fkey FOREIGN KEY (case_id) REFERENCES public.restaurant_support_cases(id) ON DELETE CASCADE;


--
-- Name: restaurant_support_notification_events restaurant_support_notification_events_recipient_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_notification_events
    ADD CONSTRAINT restaurant_support_notification_events_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_support_policies restaurant_support_policies_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_policies
    ADD CONSTRAINT restaurant_support_policies_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_table_seatings restaurant_table_seatings_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_table_seatings
    ADD CONSTRAINT restaurant_table_seatings_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.food_orders(id);


--
-- Name: restaurant_table_seatings restaurant_table_seatings_reservation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_table_seatings
    ADD CONSTRAINT restaurant_table_seatings_reservation_id_fkey FOREIGN KEY (reservation_id) REFERENCES public.restaurant_reservations(id);


--
-- Name: restaurant_table_seatings restaurant_table_seatings_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_table_seatings
    ADD CONSTRAINT restaurant_table_seatings_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id);


--
-- Name: restaurant_table_seatings restaurant_table_seatings_restaurant_id_table_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_table_seatings
    ADD CONSTRAINT restaurant_table_seatings_restaurant_id_table_id_fkey FOREIGN KEY (restaurant_id, table_id) REFERENCES public.restaurant_tables(restaurant_id, id);


--
-- Name: restaurant_table_seatings restaurant_table_seatings_waitlist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_table_seatings
    ADD CONSTRAINT restaurant_table_seatings_waitlist_id_fkey FOREIGN KEY (waitlist_id) REFERENCES public.restaurant_waitlist_entries(id);


--
-- Name: restaurant_tables restaurant_tables_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_tables
    ADD CONSTRAINT restaurant_tables_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_tables restaurant_tables_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_tables
    ADD CONSTRAINT restaurant_tables_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_tables restaurant_tables_restaurant_id_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_tables
    ADD CONSTRAINT restaurant_tables_restaurant_id_location_id_fkey FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE CASCADE;


--
-- Name: restaurant_tax_rules restaurant_tax_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_tax_rules
    ADD CONSTRAINT restaurant_tax_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_tax_rules restaurant_tax_rules_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_tax_rules
    ADD CONSTRAINT restaurant_tax_rules_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE CASCADE;


--
-- Name: restaurant_tax_rules restaurant_tax_rules_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_tax_rules
    ADD CONSTRAINT restaurant_tax_rules_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_temperature_logs restaurant_temperature_logs_area_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_temperature_logs
    ADD CONSTRAINT restaurant_temperature_logs_area_id_fkey FOREIGN KEY (area_id) REFERENCES public.restaurant_inventory_storage_areas(id) ON DELETE SET NULL;


--
-- Name: restaurant_temperature_logs restaurant_temperature_logs_corrective_action_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_temperature_logs
    ADD CONSTRAINT restaurant_temperature_logs_corrective_action_id_fkey FOREIGN KEY (corrective_action_id) REFERENCES public.restaurant_corrective_actions(id) ON DELETE SET NULL;


--
-- Name: restaurant_temperature_logs restaurant_temperature_logs_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_temperature_logs
    ADD CONSTRAINT restaurant_temperature_logs_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_temperature_logs restaurant_temperature_logs_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_temperature_logs
    ADD CONSTRAINT restaurant_temperature_logs_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_temperature_logs restaurant_temperature_logs_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_temperature_logs
    ADD CONSTRAINT restaurant_temperature_logs_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_terminal_offline_leases restaurant_terminal_offline_leases_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_leases
    ADD CONSTRAINT restaurant_terminal_offline_leases_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: restaurant_terminal_offline_leases restaurant_terminal_offline_leases_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_leases
    ADD CONSTRAINT restaurant_terminal_offline_leases_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.restaurant_devices(id);


--
-- Name: restaurant_terminal_offline_leases restaurant_terminal_offline_leases_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_leases
    ADD CONSTRAINT restaurant_terminal_offline_leases_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id);


--
-- Name: restaurant_terminal_offline_leases restaurant_terminal_offline_leases_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_leases
    ADD CONSTRAINT restaurant_terminal_offline_leases_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id);


--
-- Name: restaurant_terminal_offline_leases restaurant_terminal_offline_leases_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_leases
    ADD CONSTRAINT restaurant_terminal_offline_leases_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.restaurant_pos_shifts(id);


--
-- Name: restaurant_terminal_offline_payments restaurant_terminal_offline_payments_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_payments
    ADD CONSTRAINT restaurant_terminal_offline_payments_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id);


--
-- Name: restaurant_terminal_offline_payments restaurant_terminal_offline_payments_lease_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_payments
    ADD CONSTRAINT restaurant_terminal_offline_payments_lease_id_fkey FOREIGN KEY (lease_id) REFERENCES public.restaurant_terminal_offline_leases(id);


--
-- Name: restaurant_terminal_offline_payments restaurant_terminal_offline_payments_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_payments
    ADD CONSTRAINT restaurant_terminal_offline_payments_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id);


--
-- Name: restaurant_terminal_offline_payments restaurant_terminal_offline_payments_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_payments
    ADD CONSTRAINT restaurant_terminal_offline_payments_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id);


--
-- Name: restaurant_terminal_offline_payments restaurant_terminal_offline_payments_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_payments
    ADD CONSTRAINT restaurant_terminal_offline_payments_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id);


--
-- Name: restaurant_terminal_offline_permits restaurant_terminal_offline_permits_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_permits
    ADD CONSTRAINT restaurant_terminal_offline_permits_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: restaurant_terminal_offline_permits restaurant_terminal_offline_permits_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_permits
    ADD CONSTRAINT restaurant_terminal_offline_permits_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.restaurant_devices(id);


--
-- Name: restaurant_terminal_offline_permits restaurant_terminal_offline_permits_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_permits
    ADD CONSTRAINT restaurant_terminal_offline_permits_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id);


--
-- Name: restaurant_terminal_offline_permits restaurant_terminal_offline_permits_lease_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_permits
    ADD CONSTRAINT restaurant_terminal_offline_permits_lease_id_fkey FOREIGN KEY (lease_id) REFERENCES public.restaurant_terminal_offline_leases(id);


--
-- Name: restaurant_terminal_offline_permits restaurant_terminal_offline_permits_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_permits
    ADD CONSTRAINT restaurant_terminal_offline_permits_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id);


--
-- Name: restaurant_terminal_offline_permits restaurant_terminal_offline_permits_pos_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_permits
    ADD CONSTRAINT restaurant_terminal_offline_permits_pos_payment_id_fkey FOREIGN KEY (pos_payment_id) REFERENCES public.restaurant_pos_payments(id);


--
-- Name: restaurant_terminal_offline_permits restaurant_terminal_offline_permits_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_permits
    ADD CONSTRAINT restaurant_terminal_offline_permits_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id);


--
-- Name: restaurant_terminal_offline_permits restaurant_terminal_offline_permits_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_permits
    ADD CONSTRAINT restaurant_terminal_offline_permits_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.restaurant_pos_shifts(id);


--
-- Name: restaurant_ticket_handoffs restaurant_ticket_handoffs_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_ticket_handoffs
    ADD CONSTRAINT restaurant_ticket_handoffs_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_ticket_handoffs restaurant_ticket_handoffs_from_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_ticket_handoffs
    ADD CONSTRAINT restaurant_ticket_handoffs_from_user_id_fkey FOREIGN KEY (from_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_ticket_handoffs restaurant_ticket_handoffs_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_ticket_handoffs
    ADD CONSTRAINT restaurant_ticket_handoffs_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.food_orders(id) ON DELETE CASCADE;


--
-- Name: restaurant_ticket_handoffs restaurant_ticket_handoffs_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_ticket_handoffs
    ADD CONSTRAINT restaurant_ticket_handoffs_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_ticket_handoffs restaurant_ticket_handoffs_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_ticket_handoffs
    ADD CONSTRAINT restaurant_ticket_handoffs_to_user_id_fkey FOREIGN KEY (to_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_tip_pool_settings restaurant_tip_pool_settings_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_tip_pool_settings
    ADD CONSTRAINT restaurant_tip_pool_settings_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_tip_pool_settings restaurant_tip_pool_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_tip_pool_settings
    ADD CONSTRAINT restaurant_tip_pool_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_topup_eligibility restaurant_topup_eligibility_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_topup_eligibility
    ADD CONSTRAINT restaurant_topup_eligibility_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_topup_eligibility restaurant_topup_eligibility_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_topup_eligibility
    ADD CONSTRAINT restaurant_topup_eligibility_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_topups restaurant_topups_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_topups
    ADD CONSTRAINT restaurant_topups_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_topups restaurant_topups_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_topups
    ADD CONSTRAINT restaurant_topups_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_training_assignments restaurant_training_assignments_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_assignments
    ADD CONSTRAINT restaurant_training_assignments_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_training_assignments restaurant_training_assignments_module_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_assignments
    ADD CONSTRAINT restaurant_training_assignments_module_id_fkey FOREIGN KEY (module_id) REFERENCES public.restaurant_training_modules(id) ON DELETE CASCADE;


--
-- Name: restaurant_training_assignments restaurant_training_assignments_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_assignments
    ADD CONSTRAINT restaurant_training_assignments_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_training_assignments restaurant_training_assignments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_assignments
    ADD CONSTRAINT restaurant_training_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_training_auto_assign_rules restaurant_training_auto_assign_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_auto_assign_rules
    ADD CONSTRAINT restaurant_training_auto_assign_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_training_auto_assign_rules restaurant_training_auto_assign_rules_module_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_auto_assign_rules
    ADD CONSTRAINT restaurant_training_auto_assign_rules_module_id_fkey FOREIGN KEY (module_id) REFERENCES public.restaurant_training_modules(id) ON DELETE CASCADE;


--
-- Name: restaurant_training_auto_assign_rules restaurant_training_auto_assign_rules_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_auto_assign_rules
    ADD CONSTRAINT restaurant_training_auto_assign_rules_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_training_completions restaurant_training_completions_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_completions
    ADD CONSTRAINT restaurant_training_completions_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.restaurant_training_assignments(id) ON DELETE CASCADE;


--
-- Name: restaurant_training_module_versions restaurant_training_module_versions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_module_versions
    ADD CONSTRAINT restaurant_training_module_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_training_module_versions restaurant_training_module_versions_module_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_module_versions
    ADD CONSTRAINT restaurant_training_module_versions_module_id_fkey FOREIGN KEY (module_id) REFERENCES public.restaurant_training_modules(id) ON DELETE CASCADE;


--
-- Name: restaurant_training_modules restaurant_training_modules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_modules
    ADD CONSTRAINT restaurant_training_modules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_training_modules restaurant_training_modules_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_modules
    ADD CONSTRAINT restaurant_training_modules_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_training_questions restaurant_training_questions_module_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_questions
    ADD CONSTRAINT restaurant_training_questions_module_id_fkey FOREIGN KEY (module_id) REFERENCES public.restaurant_training_modules(id) ON DELETE CASCADE;


--
-- Name: restaurant_waitlist_entries restaurant_waitlist_entries_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_waitlist_entries
    ADD CONSTRAINT restaurant_waitlist_entries_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_waitlist_entries restaurant_waitlist_entries_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_waitlist_entries
    ADD CONSTRAINT restaurant_waitlist_entries_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_waitlist_entries restaurant_waitlist_entries_restaurant_id_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_waitlist_entries
    ADD CONSTRAINT restaurant_waitlist_entries_restaurant_id_location_id_fkey FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE CASCADE;


--
-- Name: restaurant_waitlist_entries restaurant_waitlist_entries_restaurant_id_table_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_waitlist_entries
    ADD CONSTRAINT restaurant_waitlist_entries_restaurant_id_table_id_fkey FOREIGN KEY (restaurant_id, table_id) REFERENCES public.restaurant_tables(restaurant_id, id) ON DELETE SET NULL;


--
-- Name: restaurant_waitlist_entries restaurant_waitlist_entries_table_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_waitlist_entries
    ADD CONSTRAINT restaurant_waitlist_entries_table_id_fkey FOREIGN KEY (table_id) REFERENCES public.restaurant_tables(id) ON DELETE SET NULL;


--
-- Name: review_moderation_log review_moderation_log_business_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_moderation_log
    ADD CONSTRAINT review_moderation_log_business_review_id_fkey FOREIGN KEY (business_review_id) REFERENCES public.business_reviews(id) ON DELETE CASCADE;


--
-- Name: review_moderation_log review_moderation_log_food_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_moderation_log
    ADD CONSTRAINT review_moderation_log_food_review_id_fkey FOREIGN KEY (food_review_id) REFERENCES public.food_reviews(id) ON DELETE CASCADE;


--
-- Name: review_moderation_log review_moderation_log_job_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_moderation_log
    ADD CONSTRAINT review_moderation_log_job_review_id_fkey FOREIGN KEY (job_review_id) REFERENCES public.reviews(id) ON DELETE CASCADE;


--
-- Name: review_moderation_log review_moderation_log_performed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_moderation_log
    ADD CONSTRAINT review_moderation_log_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: review_moderation_log review_moderation_log_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_moderation_log
    ADD CONSTRAINT review_moderation_log_review_id_fkey FOREIGN KEY (review_id) REFERENCES public.product_reviews(id) ON DELETE CASCADE;


--
-- Name: review_reports review_reports_business_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_business_review_id_fkey FOREIGN KEY (business_review_id) REFERENCES public.business_reviews(id) ON DELETE CASCADE;


--
-- Name: review_reports review_reports_food_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_food_review_id_fkey FOREIGN KEY (food_review_id) REFERENCES public.food_reviews(id) ON DELETE CASCADE;


--
-- Name: review_reports review_reports_job_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_job_review_id_fkey FOREIGN KEY (job_review_id) REFERENCES public.reviews(id) ON DELETE CASCADE;


--
-- Name: review_reports review_reports_reported_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_reported_by_fkey FOREIGN KEY (reported_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: review_reports review_reports_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_review_id_fkey FOREIGN KEY (review_id) REFERENCES public.product_reviews(id) ON DELETE CASCADE;


--
-- Name: review_reports review_reports_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: reviews reviews_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: reviews reviews_removed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_removed_by_fkey FOREIGN KEY (removed_by) REFERENCES public.users(id);


--
-- Name: reviews reviews_reviewee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_reviewee_id_fkey FOREIGN KEY (reviewee_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: reviews reviews_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: routing_rules routing_rules_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.routing_rules
    ADD CONSTRAINT routing_rules_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: routing_rules routing_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.routing_rules
    ADD CONSTRAINT routing_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: safety_sos_events safety_sos_events_acknowledged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.safety_sos_events
    ADD CONSTRAINT safety_sos_events_acknowledged_by_fkey FOREIGN KEY (acknowledged_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: safety_sos_events safety_sos_events_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.safety_sos_events
    ADD CONSTRAINT safety_sos_events_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: safety_sos_events safety_sos_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.safety_sos_events
    ADD CONSTRAINT safety_sos_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: satisfaction_surveys satisfaction_surveys_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.satisfaction_surveys
    ADD CONSTRAINT satisfaction_surveys_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES public.support_agents(id) ON DELETE SET NULL;


--
-- Name: satisfaction_surveys satisfaction_surveys_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.satisfaction_surveys
    ADD CONSTRAINT satisfaction_surveys_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: satisfaction_surveys satisfaction_surveys_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.satisfaction_surveys
    ADD CONSTRAINT satisfaction_surveys_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: satisfaction_surveys satisfaction_surveys_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.satisfaction_surveys
    ADD CONSTRAINT satisfaction_surveys_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: saved_helpers saved_helpers_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.saved_helpers
    ADD CONSTRAINT saved_helpers_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: saved_helpers saved_helpers_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.saved_helpers
    ADD CONSTRAINT saved_helpers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: saved_search_alerts saved_search_alerts_saved_search_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.saved_search_alerts
    ADD CONSTRAINT saved_search_alerts_saved_search_id_fkey FOREIGN KEY (saved_search_id) REFERENCES public.saved_searches(id) ON DELETE CASCADE;


--
-- Name: saved_search_content_envelopes saved_search_content_envelopes_saved_search_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.saved_search_content_envelopes
    ADD CONSTRAINT saved_search_content_envelopes_saved_search_id_fkey FOREIGN KEY (saved_search_id) REFERENCES public.msg_saved_searches(id) ON DELETE CASCADE;


--
-- Name: saved_searches saved_searches_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.saved_searches
    ADD CONSTRAINT saved_searches_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: scheduled_message_content_envelopes scheduled_message_content_envelopes_scheduled_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.scheduled_message_content_envelopes
    ADD CONSTRAINT scheduled_message_content_envelopes_scheduled_message_id_fkey FOREIGN KEY (scheduled_message_id) REFERENCES public.scheduled_messages(id) ON DELETE CASCADE;


--
-- Name: scheduled_messages scheduled_messages_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.scheduled_messages
    ADD CONSTRAINT scheduled_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: scheduled_messages scheduled_messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.scheduled_messages
    ADD CONSTRAINT scheduled_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: scheduled_messages scheduled_messages_sent_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.scheduled_messages
    ADD CONSTRAINT scheduled_messages_sent_message_id_fkey FOREIGN KEY (sent_message_id) REFERENCES public.messages(id) ON DELETE SET NULL;


--
-- Name: security_audit_log security_audit_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.security_audit_log
    ADD CONSTRAINT security_audit_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: service_account_credentials service_account_credentials_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_account_credentials
    ADD CONSTRAINT service_account_credentials_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: service_account_credentials service_account_credentials_issued_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_account_credentials
    ADD CONSTRAINT service_account_credentials_issued_by_fkey FOREIGN KEY (issued_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: service_account_credentials service_account_credentials_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_account_credentials
    ADD CONSTRAINT service_account_credentials_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: service_account_credentials service_account_credentials_provisioning_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_account_credentials
    ADD CONSTRAINT service_account_credentials_provisioning_request_id_fkey FOREIGN KEY (provisioning_request_id) REFERENCES public.signup_provisioning_requests(id) ON DELETE SET NULL;


--
-- Name: service_account_credentials service_account_credentials_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_account_credentials
    ADD CONSTRAINT service_account_credentials_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: service_cancellation_policy service_cancellation_policy_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_cancellation_policy
    ADD CONSTRAINT service_cancellation_policy_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: service_no_show_policy service_no_show_policy_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_no_show_policy
    ADD CONSTRAINT service_no_show_policy_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: service_price_calculations service_price_calculations_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_calculations
    ADD CONSTRAINT service_price_calculations_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE SET NULL;


--
-- Name: service_price_calculations service_price_calculations_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_calculations
    ADD CONSTRAINT service_price_calculations_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: service_price_calculations service_price_calculations_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_calculations
    ADD CONSTRAINT service_price_calculations_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: service_price_constraints service_price_constraints_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_constraints
    ADD CONSTRAINT service_price_constraints_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: service_price_customer_segment_rules service_price_customer_segment_rules_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_customer_segment_rules
    ADD CONSTRAINT service_price_customer_segment_rules_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.service_price_rules(id) ON DELETE CASCADE;


--
-- Name: service_price_demand_rules service_price_demand_rules_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_demand_rules
    ADD CONSTRAINT service_price_demand_rules_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.service_price_rules(id) ON DELETE CASCADE;


--
-- Name: service_price_rule_changes service_price_rule_changes_changed_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_rule_changes
    ADD CONSTRAINT service_price_rule_changes_changed_by_id_fkey FOREIGN KEY (changed_by_id) REFERENCES public.users(id);


--
-- Name: service_price_rule_changes service_price_rule_changes_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_rule_changes
    ADD CONSTRAINT service_price_rule_changes_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.service_price_rules(id) ON DELETE CASCADE;


--
-- Name: service_price_rules service_price_rules_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_rules
    ADD CONSTRAINT service_price_rules_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: service_price_rules service_price_rules_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_rules
    ADD CONSTRAINT service_price_rules_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id);


--
-- Name: service_price_rules service_price_rules_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_rules
    ADD CONSTRAINT service_price_rules_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: service_price_seasonal_rules service_price_seasonal_rules_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_seasonal_rules
    ADD CONSTRAINT service_price_seasonal_rules_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.service_price_rules(id) ON DELETE CASCADE;


--
-- Name: service_price_time_rules service_price_time_rules_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_time_rules
    ADD CONSTRAINT service_price_time_rules_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.service_price_rules(id) ON DELETE CASCADE;


--
-- Name: service_price_volume_rules service_price_volume_rules_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_volume_rules
    ADD CONSTRAINT service_price_volume_rules_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.service_price_rules(id) ON DELETE CASCADE;


--
-- Name: service_pricing_analytics service_pricing_analytics_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_pricing_analytics
    ADD CONSTRAINT service_pricing_analytics_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: service_pricing_analytics service_pricing_analytics_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_pricing_analytics
    ADD CONSTRAINT service_pricing_analytics_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: session_device_context_private session_device_context_private_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.session_device_context_private
    ADD CONSTRAINT session_device_context_private_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.sessions(id) ON DELETE CASCADE;


--
-- Name: sessions sessions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: sessions sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: settlement_statement_documents settlement_statement_documents_generated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.settlement_statement_documents
    ADD CONSTRAINT settlement_statement_documents_generated_by_fkey FOREIGN KEY (generated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: settlement_statement_documents settlement_statement_documents_scope_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.settlement_statement_documents
    ADD CONSTRAINT settlement_statement_documents_scope_business_id_fkey FOREIGN KEY (scope_business_id) REFERENCES public.businesses(id) ON DELETE RESTRICT;


--
-- Name: settlement_statement_documents settlement_statement_documents_scope_helper_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.settlement_statement_documents
    ADD CONSTRAINT settlement_statement_documents_scope_helper_user_id_fkey FOREIGN KEY (scope_helper_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: settlement_statement_documents settlement_statement_documents_scope_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.settlement_statement_documents
    ADD CONSTRAINT settlement_statement_documents_scope_restaurant_id_fkey FOREIGN KEY (scope_restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE RESTRICT;


--
-- Name: shared_cart_views shared_cart_views_shared_cart_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shared_cart_views
    ADD CONSTRAINT shared_cart_views_shared_cart_id_fkey FOREIGN KEY (shared_cart_id) REFERENCES public.shared_carts(id) ON DELETE CASCADE;


--
-- Name: shared_cart_views shared_cart_views_viewed_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shared_cart_views
    ADD CONSTRAINT shared_cart_views_viewed_by_id_fkey FOREIGN KEY (viewed_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: shared_carts shared_carts_cart_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shared_carts
    ADD CONSTRAINT shared_carts_cart_id_fkey FOREIGN KEY (cart_id) REFERENCES public.shopping_carts(id) ON DELETE CASCADE;


--
-- Name: shared_carts shared_carts_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shared_carts
    ADD CONSTRAINT shared_carts_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: shared_carts shared_carts_shared_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shared_carts
    ADD CONSTRAINT shared_carts_shared_by_fkey FOREIGN KEY (shared_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: shift_templates shift_templates_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shift_templates
    ADD CONSTRAINT shift_templates_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES public.support_agents(id) ON DELETE CASCADE;


--
-- Name: shift_templates shift_templates_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shift_templates
    ADD CONSTRAINT shift_templates_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: shipment_documents shipment_documents_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_documents
    ADD CONSTRAINT shipment_documents_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id);


--
-- Name: shipment_documents shipment_documents_shipment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_documents
    ADD CONSTRAINT shipment_documents_shipment_id_fkey FOREIGN KEY (shipment_id) REFERENCES public.shipment_records(id);


--
-- Name: shipment_documents shipment_documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_documents
    ADD CONSTRAINT shipment_documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id);


--
-- Name: shipment_milestones shipment_milestones_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_milestones
    ADD CONSTRAINT shipment_milestones_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: shipment_milestones shipment_milestones_shipment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_milestones
    ADD CONSTRAINT shipment_milestones_shipment_id_fkey FOREIGN KEY (shipment_id) REFERENCES public.shipment_records(id);


--
-- Name: shipment_records shipment_records_assigned_coordinator_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_records
    ADD CONSTRAINT shipment_records_assigned_coordinator_fkey FOREIGN KEY (assigned_coordinator) REFERENCES public.users(id);


--
-- Name: shipment_records shipment_records_lane_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_records
    ADD CONSTRAINT shipment_records_lane_id_fkey FOREIGN KEY (lane_id) REFERENCES public.logistics_lanes(id);


--
-- Name: shipment_records shipment_records_pooled_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_records
    ADD CONSTRAINT shipment_records_pooled_order_id_fkey FOREIGN KEY (pooled_order_id) REFERENCES public.pooled_orders(id);


--
-- Name: shipment_records shipment_records_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_records
    ADD CONSTRAINT shipment_records_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id);


--
-- Name: shopping_cart_items shopping_cart_items_cart_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shopping_cart_items
    ADD CONSTRAINT shopping_cart_items_cart_id_fkey FOREIGN KEY (cart_id) REFERENCES public.shopping_carts(id) ON DELETE CASCADE;


--
-- Name: shopping_cart_items shopping_cart_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shopping_cart_items
    ADD CONSTRAINT shopping_cart_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id) ON DELETE RESTRICT;


--
-- Name: shopping_carts shopping_carts_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shopping_carts
    ADD CONSTRAINT shopping_carts_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: shopping_carts shopping_carts_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shopping_carts
    ADD CONSTRAINT shopping_carts_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: signup_provisioning_decisions signup_provisioning_decisions_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_decisions
    ADD CONSTRAINT signup_provisioning_decisions_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: signup_provisioning_decisions signup_provisioning_decisions_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_decisions
    ADD CONSTRAINT signup_provisioning_decisions_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.signup_provisioning_requests(id) ON DELETE CASCADE;


--
-- Name: signup_provisioning_requests signup_provisioning_requests_acknowledged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_requests
    ADD CONSTRAINT signup_provisioning_requests_acknowledged_by_fkey FOREIGN KEY (acknowledged_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: signup_provisioning_requests signup_provisioning_requests_activation_verified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_requests
    ADD CONSTRAINT signup_provisioning_requests_activation_verified_by_fkey FOREIGN KEY (activation_verified_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: signup_provisioning_requests signup_provisioning_requests_assigned_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_requests
    ADD CONSTRAINT signup_provisioning_requests_assigned_reviewer_id_fkey FOREIGN KEY (assigned_reviewer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: signup_provisioning_requests signup_provisioning_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_requests
    ADD CONSTRAINT signup_provisioning_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: signup_provisioning_requests signup_provisioning_requests_duplicate_of_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_requests
    ADD CONSTRAINT signup_provisioning_requests_duplicate_of_id_fkey FOREIGN KEY (duplicate_of_id) REFERENCES public.signup_provisioning_requests(id) ON DELETE SET NULL;


--
-- Name: signup_provisioning_requests signup_provisioning_requests_escalated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_requests
    ADD CONSTRAINT signup_provisioning_requests_escalated_by_fkey FOREIGN KEY (escalated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: signup_provisioning_requests signup_provisioning_requests_handoff_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_requests
    ADD CONSTRAINT signup_provisioning_requests_handoff_by_fkey FOREIGN KEY (handoff_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: signup_provisioning_requests signup_provisioning_requests_issued_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_requests
    ADD CONSTRAINT signup_provisioning_requests_issued_by_fkey FOREIGN KEY (issued_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: signup_provisioning_requests signup_provisioning_requests_owner_acknowledged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_requests
    ADD CONSTRAINT signup_provisioning_requests_owner_acknowledged_by_fkey FOREIGN KEY (owner_acknowledged_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: signup_provisioning_requests signup_provisioning_requests_service_account_credential_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_requests
    ADD CONSTRAINT signup_provisioning_requests_service_account_credential_id_fkey FOREIGN KEY (service_account_credential_id) REFERENCES public.service_account_credentials(id) ON DELETE SET NULL;


--
-- Name: signup_provisioning_requests signup_provisioning_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_requests
    ADD CONSTRAINT signup_provisioning_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: sinking_funds sinking_funds_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sinking_funds
    ADD CONSTRAINT sinking_funds_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: site_links site_links_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.site_links
    ADD CONSTRAINT site_links_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: site_visits site_visits_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.site_visits
    ADD CONSTRAINT site_visits_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: skill_badges skill_badges_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.skill_badges
    ADD CONSTRAINT skill_badges_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: sms_logs sms_logs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sms_logs
    ADD CONSTRAINT sms_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: sms_opt_in_tokens sms_opt_in_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sms_opt_in_tokens
    ADD CONSTRAINT sms_opt_in_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: sourcing_requests sourcing_requests_assigned_operator_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sourcing_requests
    ADD CONSTRAINT sourcing_requests_assigned_operator_fkey FOREIGN KEY (assigned_operator) REFERENCES public.users(id);


--
-- Name: sourcing_requests sourcing_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sourcing_requests
    ADD CONSTRAINT sourcing_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id);


--
-- Name: sourcing_requests sourcing_requests_lane_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sourcing_requests
    ADD CONSTRAINT sourcing_requests_lane_id_fkey FOREIGN KEY (lane_id) REFERENCES public.logistics_lanes(id);


--
-- Name: sourcing_requests sourcing_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sourcing_requests
    ADD CONSTRAINT sourcing_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: staff_offboarding_records staff_offboarding_records_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.staff_offboarding_records
    ADD CONSTRAINT staff_offboarding_records_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: staff_offboarding_records staff_offboarding_records_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.staff_offboarding_records
    ADD CONSTRAINT staff_offboarding_records_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.business_members(id) ON DELETE SET NULL;


--
-- Name: staff_offboarding_records staff_offboarding_records_reassigned_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.staff_offboarding_records
    ADD CONSTRAINT staff_offboarding_records_reassigned_to_user_id_fkey FOREIGN KEY (reassigned_to_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: staff_offboarding_records staff_offboarding_records_rehired_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.staff_offboarding_records
    ADD CONSTRAINT staff_offboarding_records_rehired_membership_id_fkey FOREIGN KEY (rehired_membership_id) REFERENCES public.business_members(id) ON DELETE SET NULL;


--
-- Name: staff_offboarding_records staff_offboarding_records_removed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.staff_offboarding_records
    ADD CONSTRAINT staff_offboarding_records_removed_by_fkey FOREIGN KEY (removed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: staff_offboarding_records staff_offboarding_records_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.staff_offboarding_records
    ADD CONSTRAINT staff_offboarding_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: staff_performance_metrics staff_performance_metrics_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.staff_performance_metrics
    ADD CONSTRAINT staff_performance_metrics_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: staff_performance_metrics staff_performance_metrics_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.staff_performance_metrics
    ADD CONSTRAINT staff_performance_metrics_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: statement_account_jobs statement_account_jobs_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_account_jobs
    ADD CONSTRAINT statement_account_jobs_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: statement_account_jobs statement_account_jobs_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_account_jobs
    ADD CONSTRAINT statement_account_jobs_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.statement_issuance_runs(id) ON DELETE CASCADE;


--
-- Name: statement_amendment_proposals statement_amendment_proposals_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_proposals
    ADD CONSTRAINT statement_amendment_proposals_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: statement_amendment_proposals statement_amendment_proposals_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_proposals
    ADD CONSTRAINT statement_amendment_proposals_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.credit_statement_documents(id) ON DELETE RESTRICT;


--
-- Name: statement_amendment_proposals statement_amendment_proposals_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_proposals
    ADD CONSTRAINT statement_amendment_proposals_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: statement_amendment_proposals statement_amendment_proposals_settlement_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_proposals
    ADD CONSTRAINT statement_amendment_proposals_settlement_document_id_fkey FOREIGN KEY (settlement_document_id) REFERENCES public.settlement_statement_documents(id) ON DELETE RESTRICT;


--
-- Name: statement_amendment_publication_attempts statement_amendment_publication_attempts_proposal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_publication_attempts
    ADD CONSTRAINT statement_amendment_publication_attempts_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES public.statement_amendment_proposals(id) ON DELETE CASCADE;


--
-- Name: statement_amendment_publication_attempts statement_amendment_publication_attempts_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_publication_attempts
    ADD CONSTRAINT statement_amendment_publication_attempts_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.statement_amendment_versions(id) ON DELETE SET NULL;


--
-- Name: statement_amendment_versions statement_amendment_versions_artifact_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_versions
    ADD CONSTRAINT statement_amendment_versions_artifact_id_fkey FOREIGN KEY (artifact_id) REFERENCES public.statement_artifacts(id) ON DELETE RESTRICT;


--
-- Name: statement_amendment_versions statement_amendment_versions_next_period_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_versions
    ADD CONSTRAINT statement_amendment_versions_next_period_document_id_fkey FOREIGN KEY (next_period_document_id) REFERENCES public.credit_statement_documents(id) ON DELETE RESTRICT;


--
-- Name: statement_amendment_versions statement_amendment_versions_original_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_versions
    ADD CONSTRAINT statement_amendment_versions_original_document_id_fkey FOREIGN KEY (original_document_id) REFERENCES public.credit_statement_documents(id) ON DELETE RESTRICT;


--
-- Name: statement_amendment_versions statement_amendment_versions_proposal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_versions
    ADD CONSTRAINT statement_amendment_versions_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES public.statement_amendment_proposals(id) ON DELETE RESTRICT;


--
-- Name: statement_amendment_versions statement_amendment_versions_settlement_next_period_docume_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_versions
    ADD CONSTRAINT statement_amendment_versions_settlement_next_period_docume_fkey FOREIGN KEY (settlement_next_period_document_id) REFERENCES public.settlement_statement_documents(id) ON DELETE RESTRICT;


--
-- Name: statement_amendment_versions statement_amendment_versions_settlement_original_document__fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_versions
    ADD CONSTRAINT statement_amendment_versions_settlement_original_document__fkey FOREIGN KEY (settlement_original_document_id) REFERENCES public.settlement_statement_documents(id) ON DELETE RESTRICT;


--
-- Name: statement_amendment_versions statement_amendment_versions_supersedes_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_versions
    ADD CONSTRAINT statement_amendment_versions_supersedes_version_id_fkey FOREIGN KEY (supersedes_version_id) REFERENCES public.statement_amendment_versions(id) ON DELETE RESTRICT;


--
-- Name: statement_artifacts statement_artifacts_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_artifacts
    ADD CONSTRAINT statement_artifacts_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.credit_statement_documents(id) ON DELETE RESTRICT;


--
-- Name: statement_artifacts statement_artifacts_settlement_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_artifacts
    ADD CONSTRAINT statement_artifacts_settlement_document_id_fkey FOREIGN KEY (settlement_document_id) REFERENCES public.settlement_statement_documents(id) ON DELETE RESTRICT;


--
-- Name: statement_artifacts statement_artifacts_snapshot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_artifacts
    ADD CONSTRAINT statement_artifacts_snapshot_id_fkey FOREIGN KEY (snapshot_id) REFERENCES public.statement_snapshots(id) ON DELETE RESTRICT;


--
-- Name: statement_entry_annotations statement_entry_annotations_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_entry_annotations
    ADD CONSTRAINT statement_entry_annotations_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: statement_entry_notes statement_entry_notes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_entry_notes
    ADD CONSTRAINT statement_entry_notes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: statement_export_cancellations statement_export_cancellations_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_export_cancellations
    ADD CONSTRAINT statement_export_cancellations_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.statement_export_jobs(id) ON DELETE RESTRICT;


--
-- Name: statement_export_files statement_export_files_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_export_files
    ADD CONSTRAINT statement_export_files_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.statement_export_jobs(id) ON DELETE RESTRICT;


--
-- Name: statement_export_jobs statement_export_jobs_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_export_jobs
    ADD CONSTRAINT statement_export_jobs_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id);


--
-- Name: statement_export_rows statement_export_rows_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_export_rows
    ADD CONSTRAINT statement_export_rows_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.statement_export_jobs(id) ON DELETE RESTRICT;


--
-- Name: statement_publication_attempts statement_publication_attempts_artifact_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_publication_attempts
    ADD CONSTRAINT statement_publication_attempts_artifact_id_fkey FOREIGN KEY (artifact_id) REFERENCES public.statement_artifacts(id) ON DELETE CASCADE;


--
-- Name: statement_reports statement_reports_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_reports
    ADD CONSTRAINT statement_reports_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: statement_reports statement_reports_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_reports
    ADD CONSTRAINT statement_reports_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: statement_saved_views statement_saved_views_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_saved_views
    ADD CONSTRAINT statement_saved_views_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: statement_snapshot_chunks statement_snapshot_chunks_snapshot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_snapshot_chunks
    ADD CONSTRAINT statement_snapshot_chunks_snapshot_id_fkey FOREIGN KEY (snapshot_id) REFERENCES public.statement_snapshots(id) ON DELETE CASCADE;


--
-- Name: statement_snapshots statement_snapshots_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_snapshots
    ADD CONSTRAINT statement_snapshots_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id);


--
-- Name: store_hub_offline_sales store_hub_offline_sales_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hub_offline_sales
    ADD CONSTRAINT store_hub_offline_sales_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: store_hub_offline_sales store_hub_offline_sales_hub_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hub_offline_sales
    ADD CONSTRAINT store_hub_offline_sales_hub_id_fkey FOREIGN KEY (hub_id) REFERENCES public.store_hubs(id) ON DELETE SET NULL;


--
-- Name: store_hub_offline_sales store_hub_offline_sales_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hub_offline_sales
    ADD CONSTRAINT store_hub_offline_sales_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE CASCADE;


--
-- Name: store_hub_offline_sales store_hub_offline_sales_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hub_offline_sales
    ADD CONSTRAINT store_hub_offline_sales_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE CASCADE;


--
-- Name: store_hub_offline_sales store_hub_offline_sales_pos_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hub_offline_sales
    ADD CONSTRAINT store_hub_offline_sales_pos_payment_id_fkey FOREIGN KEY (pos_payment_id) REFERENCES public.restaurant_pos_payments(id) ON DELETE SET NULL;


--
-- Name: store_hub_offline_sales store_hub_offline_sales_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hub_offline_sales
    ADD CONSTRAINT store_hub_offline_sales_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: store_hub_offline_sales store_hub_offline_sales_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hub_offline_sales
    ADD CONSTRAINT store_hub_offline_sales_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.restaurant_pos_shifts(id) ON DELETE SET NULL;


--
-- Name: store_hubs store_hubs_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hubs
    ADD CONSTRAINT store_hubs_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: store_hubs store_hubs_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hubs
    ADD CONSTRAINT store_hubs_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.restaurant_devices(id) ON DELETE SET NULL;


--
-- Name: store_hubs store_hubs_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hubs
    ADD CONSTRAINT store_hubs_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE CASCADE;


--
-- Name: store_hubs store_hubs_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hubs
    ADD CONSTRAINT store_hubs_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: store_hubs store_hubs_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hubs
    ADD CONSTRAINT store_hubs_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: subscription_events subscription_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.subscription_events
    ADD CONSTRAINT subscription_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: subscriptions subscriptions_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plans(id);


--
-- Name: subscriptions subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: supplier_products supplier_products_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_products
    ADD CONSTRAINT supplier_products_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: supplier_products supplier_products_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_products
    ADD CONSTRAINT supplier_products_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: supplier_products supplier_products_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_products
    ADD CONSTRAINT supplier_products_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.supplier_profiles(id);


--
-- Name: supplier_profiles supplier_profiles_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_profiles
    ADD CONSTRAINT supplier_profiles_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: supplier_profiles supplier_profiles_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_profiles
    ADD CONSTRAINT supplier_profiles_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: supplier_quotes supplier_quotes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_quotes
    ADD CONSTRAINT supplier_quotes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: supplier_quotes supplier_quotes_lane_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_quotes
    ADD CONSTRAINT supplier_quotes_lane_id_fkey FOREIGN KEY (lane_id) REFERENCES public.logistics_lanes(id);


--
-- Name: supplier_quotes supplier_quotes_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_quotes
    ADD CONSTRAINT supplier_quotes_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id);


--
-- Name: supplier_quotes supplier_quotes_sourcing_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_quotes
    ADD CONSTRAINT supplier_quotes_sourcing_request_id_fkey FOREIGN KEY (sourcing_request_id) REFERENCES public.sourcing_requests(id);


--
-- Name: supplier_quotes supplier_quotes_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_quotes
    ADD CONSTRAINT supplier_quotes_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.supplier_profiles(id);


--
-- Name: supplier_quotes supplier_quotes_supplier_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_quotes
    ADD CONSTRAINT supplier_quotes_supplier_product_id_fkey FOREIGN KEY (supplier_product_id) REFERENCES public.supplier_products(id);


--
-- Name: supply_daily supply_daily_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supply_daily
    ADD CONSTRAINT supply_daily_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: supply_daily supply_daily_postal_ref_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supply_daily
    ADD CONSTRAINT supply_daily_postal_ref_fkey FOREIGN KEY (postal_ref) REFERENCES public.geo_postal_centroids(id);


--
-- Name: supply_subject_daily supply_subject_daily_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supply_subject_daily
    ADD CONSTRAINT supply_subject_daily_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: supply_subject_daily supply_subject_daily_postal_ref_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supply_subject_daily
    ADD CONSTRAINT supply_subject_daily_postal_ref_fkey FOREIGN KEY (postal_ref) REFERENCES public.geo_postal_centroids(id);


--
-- Name: supply_subject_daily supply_subject_daily_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supply_subject_daily
    ADD CONSTRAINT supply_subject_daily_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: support_admin_settings support_admin_settings_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_admin_settings
    ADD CONSTRAINT support_admin_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: support_admin_settings support_admin_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_admin_settings
    ADD CONSTRAINT support_admin_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: support_agent_hiring_profiles support_agent_hiring_profiles_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_agent_hiring_profiles
    ADD CONSTRAINT support_agent_hiring_profiles_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: support_agent_hiring_profiles support_agent_hiring_profiles_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_agent_hiring_profiles
    ADD CONSTRAINT support_agent_hiring_profiles_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: support_agent_hiring_profiles support_agent_hiring_profiles_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_agent_hiring_profiles
    ADD CONSTRAINT support_agent_hiring_profiles_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: support_agents support_agents_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_agents
    ADD CONSTRAINT support_agents_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: support_agents support_agents_employer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_agents
    ADD CONSTRAINT support_agents_employer_id_fkey FOREIGN KEY (employer_id) REFERENCES public.support_employers(id) ON DELETE CASCADE;


--
-- Name: support_agents support_agents_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_agents
    ADD CONSTRAINT support_agents_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: support_ai_reply_drafts support_ai_reply_drafts_applied_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_ai_reply_drafts
    ADD CONSTRAINT support_ai_reply_drafts_applied_by_fkey FOREIGN KEY (applied_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: support_ai_reply_drafts support_ai_reply_drafts_applied_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_ai_reply_drafts
    ADD CONSTRAINT support_ai_reply_drafts_applied_message_id_fkey FOREIGN KEY (applied_message_id) REFERENCES public.support_conversation_messages(id) ON DELETE SET NULL;


--
-- Name: support_ai_reply_drafts support_ai_reply_drafts_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_ai_reply_drafts
    ADD CONSTRAINT support_ai_reply_drafts_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: support_ai_reply_drafts support_ai_reply_drafts_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_ai_reply_drafts
    ADD CONSTRAINT support_ai_reply_drafts_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: support_ai_reply_drafts support_ai_reply_drafts_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_ai_reply_drafts
    ADD CONSTRAINT support_ai_reply_drafts_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: support_callback_requests support_callback_requests_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_callback_requests
    ADD CONSTRAINT support_callback_requests_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES public.support_agents(id) ON DELETE SET NULL;


--
-- Name: support_callback_requests support_callback_requests_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_callback_requests
    ADD CONSTRAINT support_callback_requests_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE SET NULL;


--
-- Name: support_callback_requests support_callback_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_callback_requests
    ADD CONSTRAINT support_callback_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: support_channel_deliveries support_channel_deliveries_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_channel_deliveries
    ADD CONSTRAINT support_channel_deliveries_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: support_channel_deliveries support_channel_deliveries_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_channel_deliveries
    ADD CONSTRAINT support_channel_deliveries_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.support_conversation_messages(id) ON DELETE SET NULL;


--
-- Name: support_channel_events support_channel_events_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_channel_events
    ADD CONSTRAINT support_channel_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: support_channel_events support_channel_events_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_channel_events
    ADD CONSTRAINT support_channel_events_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE SET NULL;


--
-- Name: support_chat_actions support_chat_actions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_chat_actions
    ADD CONSTRAINT support_chat_actions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: support_chat_replies support_chat_replies_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_chat_replies
    ADD CONSTRAINT support_chat_replies_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: support_conversation_lifecycle_events support_conversation_lifecycle_events_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_lifecycle_events
    ADD CONSTRAINT support_conversation_lifecycle_events_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: support_conversation_lifecycle_events support_conversation_lifecycle_events_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_lifecycle_events
    ADD CONSTRAINT support_conversation_lifecycle_events_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: support_conversation_messages support_conversation_messages_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_messages
    ADD CONSTRAINT support_conversation_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: support_conversation_messages support_conversation_messages_redacted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_messages
    ADD CONSTRAINT support_conversation_messages_redacted_by_fkey FOREIGN KEY (redacted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: support_conversation_messages support_conversation_messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_messages
    ADD CONSTRAINT support_conversation_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: support_conversation_qa_review_history support_conversation_qa_review_history_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_qa_review_history
    ADD CONSTRAINT support_conversation_qa_review_history_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: support_conversation_qa_review_history support_conversation_qa_review_history_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_qa_review_history
    ADD CONSTRAINT support_conversation_qa_review_history_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: support_conversation_qa_reviews support_conversation_qa_reviews_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_qa_reviews
    ADD CONSTRAINT support_conversation_qa_reviews_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: support_conversation_qa_reviews support_conversation_qa_reviews_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_qa_reviews
    ADD CONSTRAINT support_conversation_qa_reviews_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: support_conversation_reviews support_conversation_reviews_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_reviews
    ADD CONSTRAINT support_conversation_reviews_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: support_conversation_reviews support_conversation_reviews_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_reviews
    ADD CONSTRAINT support_conversation_reviews_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: support_conversations support_conversations_access_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversations
    ADD CONSTRAINT support_conversations_access_request_id_fkey FOREIGN KEY (access_request_id) REFERENCES public.access_requests(id) ON DELETE SET NULL;


--
-- Name: support_conversations support_conversations_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversations
    ADD CONSTRAINT support_conversations_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES public.support_agents(id) ON DELETE SET NULL;


--
-- Name: support_conversations support_conversations_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversations
    ADD CONSTRAINT support_conversations_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: support_conversations support_conversations_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversations
    ADD CONSTRAINT support_conversations_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: support_conversations support_conversations_escalated_from_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversations
    ADD CONSTRAINT support_conversations_escalated_from_fkey FOREIGN KEY (escalated_from) REFERENCES public.support_agents(id) ON DELETE SET NULL;


--
-- Name: support_conversations support_conversations_franchise_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversations
    ADD CONSTRAINT support_conversations_franchise_application_id_fkey FOREIGN KEY (franchise_application_id) REFERENCES public.franchise_applications(id) ON DELETE SET NULL;


--
-- Name: support_conversations support_conversations_franchise_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversations
    ADD CONSTRAINT support_conversations_franchise_location_id_fkey FOREIGN KEY (franchise_location_id) REFERENCES public.franchise_locations(id) ON DELETE SET NULL;


--
-- Name: support_conversations support_conversations_merged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversations
    ADD CONSTRAINT support_conversations_merged_by_fkey FOREIGN KEY (merged_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: support_conversations support_conversations_merged_into_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversations
    ADD CONSTRAINT support_conversations_merged_into_conversation_id_fkey FOREIGN KEY (merged_into_conversation_id) REFERENCES public.support_conversations(id) ON DELETE RESTRICT;


--
-- Name: support_email_outbox support_email_outbox_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_email_outbox
    ADD CONSTRAINT support_email_outbox_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: support_employers support_employers_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_employers
    ADD CONSTRAINT support_employers_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: support_employers support_employers_helper_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_employers
    ADD CONSTRAINT support_employers_helper_user_id_fkey FOREIGN KEY (helper_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: support_follow_up_reminders support_follow_up_reminders_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_follow_up_reminders
    ADD CONSTRAINT support_follow_up_reminders_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: support_follow_up_reminders support_follow_up_reminders_completed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_follow_up_reminders
    ADD CONSTRAINT support_follow_up_reminders_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: support_follow_up_reminders support_follow_up_reminders_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_follow_up_reminders
    ADD CONSTRAINT support_follow_up_reminders_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: support_follow_up_reminders support_follow_up_reminders_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_follow_up_reminders
    ADD CONSTRAINT support_follow_up_reminders_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: support_guest_verifications support_guest_verifications_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_guest_verifications
    ADD CONSTRAINT support_guest_verifications_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: support_queue support_queue_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_queue
    ADD CONSTRAINT support_queue_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: support_queue support_queue_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_queue
    ADD CONSTRAINT support_queue_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: support_queue support_queue_routed_to_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_queue
    ADD CONSTRAINT support_queue_routed_to_agent_id_fkey FOREIGN KEY (routed_to_agent_id) REFERENCES public.support_agents(id) ON DELETE SET NULL;


--
-- Name: support_shift_definitions support_shift_definitions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_shift_definitions
    ADD CONSTRAINT support_shift_definitions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: support_shift_definitions support_shift_definitions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_shift_definitions
    ADD CONSTRAINT support_shift_definitions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: support_sla_targets support_sla_targets_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_sla_targets
    ADD CONSTRAINT support_sla_targets_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: support_teams support_teams_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_teams
    ADD CONSTRAINT support_teams_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: support_teams support_teams_manager_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_teams
    ADD CONSTRAINT support_teams_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES public.support_agents(id) ON DELETE SET NULL;


--
-- Name: support_transcript_content_envelopes support_transcript_content_envelopes_transcript_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_transcript_content_envelopes
    ADD CONSTRAINT support_transcript_content_envelopes_transcript_id_fkey FOREIGN KEY (transcript_id) REFERENCES public.msg_support_transcripts(id) ON DELETE CASCADE;


--
-- Name: team_daily_performance team_daily_performance_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_daily_performance
    ADD CONSTRAINT team_daily_performance_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: team_daily_performance team_daily_performance_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_daily_performance
    ADD CONSTRAINT team_daily_performance_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.support_teams(id) ON DELETE CASCADE;


--
-- Name: team_members team_members_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES public.support_agents(id) ON DELETE CASCADE;


--
-- Name: team_members team_members_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.support_teams(id) ON DELETE CASCADE;


--
-- Name: team_notes team_notes_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_notes
    ADD CONSTRAINT team_notes_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: team_notes team_notes_created_by_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_notes
    ADD CONSTRAINT team_notes_created_by_membership_id_fkey FOREIGN KEY (created_by_membership_id) REFERENCES public.business_members(id) ON DELETE SET NULL;


--
-- Name: team_notes team_notes_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_notes
    ADD CONSTRAINT team_notes_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: team_notes team_notes_customer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_notes
    ADD CONSTRAINT team_notes_customer_user_id_fkey FOREIGN KEY (customer_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: team_role_permissions team_role_permissions_permission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_role_permissions
    ADD CONSTRAINT team_role_permissions_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES public.team_permissions(id) ON DELETE CASCADE;


--
-- Name: team_role_permissions team_role_permissions_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_role_permissions
    ADD CONSTRAINT team_role_permissions_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.team_roles(id) ON DELETE CASCADE;


--
-- Name: team_skills team_skills_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_skills
    ADD CONSTRAINT team_skills_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.support_teams(id) ON DELETE CASCADE;


--
-- Name: template_access template_access_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.template_access
    ADD CONSTRAINT template_access_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: template_access template_access_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.template_access
    ADD CONSTRAINT template_access_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tool_contact_history tool_contact_history_inquirer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_contact_history
    ADD CONSTRAINT tool_contact_history_inquirer_id_fkey FOREIGN KEY (inquirer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tool_contact_history tool_contact_history_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_contact_history
    ADD CONSTRAINT tool_contact_history_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tool_contact_history tool_contact_history_tool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_contact_history
    ADD CONSTRAINT tool_contact_history_tool_id_fkey FOREIGN KEY (tool_id) REFERENCES public.tool_rentals(id) ON DELETE CASCADE;


--
-- Name: tool_rental_cancellation_recoveries tool_rental_cancellation_recoveries_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_cancellation_recoveries
    ADD CONSTRAINT tool_rental_cancellation_recoveries_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.tool_rentals_bookings(id) ON DELETE CASCADE;


--
-- Name: tool_rental_cancellation_recoveries tool_rental_cancellation_recoveries_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_cancellation_recoveries
    ADD CONSTRAINT tool_rental_cancellation_recoveries_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: tool_rental_cancellation_recoveries tool_rental_cancellation_recoveries_settled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_cancellation_recoveries
    ADD CONSTRAINT tool_rental_cancellation_recoveries_settled_by_fkey FOREIGN KEY (settled_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: tool_rental_damage_claims tool_rental_damage_claims_acknowledged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_damage_claims
    ADD CONSTRAINT tool_rental_damage_claims_acknowledged_by_fkey FOREIGN KEY (acknowledged_by) REFERENCES public.users(id);


--
-- Name: tool_rental_damage_claims tool_rental_damage_claims_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_damage_claims
    ADD CONSTRAINT tool_rental_damage_claims_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.tool_rentals_bookings(id) ON DELETE CASCADE;


--
-- Name: tool_rental_damage_claims tool_rental_damage_claims_evidence_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_damage_claims
    ADD CONSTRAINT tool_rental_damage_claims_evidence_report_id_fkey FOREIGN KEY (evidence_report_id) REFERENCES public.equipment_reports(id) ON DELETE SET NULL;


--
-- Name: tool_rental_damage_claims tool_rental_damage_claims_filed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_damage_claims
    ADD CONSTRAINT tool_rental_damage_claims_filed_by_fkey FOREIGN KEY (filed_by) REFERENCES public.users(id);


--
-- Name: tool_rental_damage_claims tool_rental_damage_claims_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_damage_claims
    ADD CONSTRAINT tool_rental_damage_claims_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id);


--
-- Name: tool_rental_damage_claims tool_rental_damage_claims_tool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_damage_claims
    ADD CONSTRAINT tool_rental_damage_claims_tool_id_fkey FOREIGN KEY (tool_id) REFERENCES public.tool_rentals(id) ON DELETE CASCADE;


--
-- Name: tool_rental_escalation_messages tool_rental_escalation_messages_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_escalation_messages
    ADD CONSTRAINT tool_rental_escalation_messages_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id);


--
-- Name: tool_rental_escalation_messages tool_rental_escalation_messages_escalation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_escalation_messages
    ADD CONSTRAINT tool_rental_escalation_messages_escalation_id_fkey FOREIGN KEY (escalation_id) REFERENCES public.tool_rental_escalations(id) ON DELETE CASCADE;


--
-- Name: tool_rental_escalations tool_rental_escalations_acknowledged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_escalations
    ADD CONSTRAINT tool_rental_escalations_acknowledged_by_fkey FOREIGN KEY (acknowledged_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: tool_rental_escalations tool_rental_escalations_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_escalations
    ADD CONSTRAINT tool_rental_escalations_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.tool_rentals_bookings(id) ON DELETE CASCADE;


--
-- Name: tool_rental_escalations tool_rental_escalations_opened_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_escalations
    ADD CONSTRAINT tool_rental_escalations_opened_by_fkey FOREIGN KEY (opened_by) REFERENCES public.users(id);


--
-- Name: tool_rental_escalations tool_rental_escalations_tool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_escalations
    ADD CONSTRAINT tool_rental_escalations_tool_id_fkey FOREIGN KEY (tool_id) REFERENCES public.tool_rentals(id) ON DELETE CASCADE;


--
-- Name: tool_rental_followups tool_rental_followups_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_followups
    ADD CONSTRAINT tool_rental_followups_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.tool_rentals_bookings(id) ON DELETE SET NULL;


--
-- Name: tool_rental_followups tool_rental_followups_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_followups
    ADD CONSTRAINT tool_rental_followups_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id);


--
-- Name: tool_rental_followups tool_rental_followups_renter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_followups
    ADD CONSTRAINT tool_rental_followups_renter_id_fkey FOREIGN KEY (renter_id) REFERENCES public.users(id);


--
-- Name: tool_rental_followups tool_rental_followups_tool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_followups
    ADD CONSTRAINT tool_rental_followups_tool_id_fkey FOREIGN KEY (tool_id) REFERENCES public.tool_rentals(id) ON DELETE SET NULL;


--
-- Name: tool_rental_invoices tool_rental_invoices_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_invoices
    ADD CONSTRAINT tool_rental_invoices_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.tool_rentals_bookings(id) ON DELETE CASCADE;


--
-- Name: tool_rental_invoices tool_rental_invoices_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_invoices
    ADD CONSTRAINT tool_rental_invoices_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tool_rental_invoices tool_rental_invoices_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_invoices
    ADD CONSTRAINT tool_rental_invoices_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tool_rental_invoices tool_rental_invoices_owner_payment_method_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_invoices
    ADD CONSTRAINT tool_rental_invoices_owner_payment_method_id_fkey FOREIGN KEY (owner_payment_method_id) REFERENCES public.owner_payment_methods(id);


--
-- Name: tool_rental_invoices tool_rental_invoices_payment_proof_submitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_invoices
    ADD CONSTRAINT tool_rental_invoices_payment_proof_submitted_by_fkey FOREIGN KEY (payment_proof_submitted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: tool_rental_invoices tool_rental_invoices_tool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_invoices
    ADD CONSTRAINT tool_rental_invoices_tool_id_fkey FOREIGN KEY (tool_id) REFERENCES public.tool_rentals(id) ON DELETE CASCADE;


--
-- Name: tool_rental_maintenance_events tool_rental_maintenance_events_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_maintenance_events
    ADD CONSTRAINT tool_rental_maintenance_events_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id);


--
-- Name: tool_rental_maintenance_events tool_rental_maintenance_events_repair_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_maintenance_events
    ADD CONSTRAINT tool_rental_maintenance_events_repair_record_id_fkey FOREIGN KEY (repair_record_id) REFERENCES public.equipment_records(id) ON DELETE SET NULL;


--
-- Name: tool_rental_maintenance_events tool_rental_maintenance_events_tool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_maintenance_events
    ADD CONSTRAINT tool_rental_maintenance_events_tool_id_fkey FOREIGN KEY (tool_id) REFERENCES public.tool_rentals(id) ON DELETE CASCADE;


--
-- Name: tool_rental_notifications tool_rental_notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_notifications
    ADD CONSTRAINT tool_rental_notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tool_rental_report_evidence tool_rental_report_evidence_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_report_evidence
    ADD CONSTRAINT tool_rental_report_evidence_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.tool_rentals_bookings(id) ON DELETE CASCADE;


--
-- Name: tool_rental_report_evidence tool_rental_report_evidence_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_report_evidence
    ADD CONSTRAINT tool_rental_report_evidence_report_id_fkey FOREIGN KEY (report_id) REFERENCES public.equipment_reports(id) ON DELETE CASCADE;


--
-- Name: tool_rental_report_evidence tool_rental_report_evidence_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_report_evidence
    ADD CONSTRAINT tool_rental_report_evidence_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id);


--
-- Name: tool_rental_safety_documents tool_rental_safety_documents_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_safety_documents
    ADD CONSTRAINT tool_rental_safety_documents_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id);


--
-- Name: tool_rental_safety_documents tool_rental_safety_documents_tool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_safety_documents
    ADD CONSTRAINT tool_rental_safety_documents_tool_id_fkey FOREIGN KEY (tool_id) REFERENCES public.tool_rentals(id) ON DELETE CASCADE;


--
-- Name: tool_rental_terms_acceptance tool_rental_terms_acceptance_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_terms_acceptance
    ADD CONSTRAINT tool_rental_terms_acceptance_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.tool_rentals_bookings(id) ON DELETE CASCADE;


--
-- Name: tool_rental_terms_acceptance tool_rental_terms_acceptance_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_terms_acceptance
    ADD CONSTRAINT tool_rental_terms_acceptance_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tool_rentals_analytics tool_rentals_analytics_tool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals_analytics
    ADD CONSTRAINT tool_rentals_analytics_tool_id_fkey FOREIGN KEY (tool_id) REFERENCES public.tool_rentals(id) ON DELETE SET NULL;


--
-- Name: tool_rentals_analytics tool_rentals_analytics_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals_analytics
    ADD CONSTRAINT tool_rentals_analytics_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: tool_rentals_bookings tool_rentals_bookings_checkout_acknowledged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals_bookings
    ADD CONSTRAINT tool_rentals_bookings_checkout_acknowledged_by_fkey FOREIGN KEY (checkout_acknowledged_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: tool_rentals_bookings tool_rentals_bookings_checkout_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals_bookings
    ADD CONSTRAINT tool_rentals_bookings_checkout_report_id_fkey FOREIGN KEY (checkout_report_id) REFERENCES public.equipment_reports(id) ON DELETE SET NULL;


--
-- Name: tool_rentals_bookings tool_rentals_bookings_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals_bookings
    ADD CONSTRAINT tool_rentals_bookings_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tool_rentals_bookings tool_rentals_bookings_deposit_acknowledged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals_bookings
    ADD CONSTRAINT tool_rentals_bookings_deposit_acknowledged_by_fkey FOREIGN KEY (deposit_acknowledged_by) REFERENCES public.users(id);


--
-- Name: tool_rentals_bookings tool_rentals_bookings_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals_bookings
    ADD CONSTRAINT tool_rentals_bookings_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tool_rentals_bookings tool_rentals_bookings_return_reschedule_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals_bookings
    ADD CONSTRAINT tool_rentals_bookings_return_reschedule_proposed_by_fkey FOREIGN KEY (return_reschedule_proposed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: tool_rentals_bookings tool_rentals_bookings_tool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals_bookings
    ADD CONSTRAINT tool_rentals_bookings_tool_id_fkey FOREIGN KEY (tool_id) REFERENCES public.tool_rentals(id) ON DELETE CASCADE;


--
-- Name: tool_rentals tool_rentals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals
    ADD CONSTRAINT tool_rentals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tool_reviews tool_reviews_tool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_reviews
    ADD CONSTRAINT tool_reviews_tool_id_fkey FOREIGN KEY (tool_id) REFERENCES public.tool_rentals(id) ON DELETE CASCADE;


--
-- Name: tool_reviews tool_reviews_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_reviews
    ADD CONSTRAINT tool_reviews_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tool_terms_ip_private tool_terms_ip_private_acceptance_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_terms_ip_private
    ADD CONSTRAINT tool_terms_ip_private_acceptance_id_fkey FOREIGN KEY (acceptance_id) REFERENCES public.tool_rental_terms_acceptance(id) ON DELETE CASCADE;


--
-- Name: totp_used_counters totp_used_counters_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.totp_used_counters
    ADD CONSTRAINT totp_used_counters_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tracking_consent_current tracking_consent_current_consent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tracking_consent_current
    ADD CONSTRAINT tracking_consent_current_consent_id_fkey FOREIGN KEY (consent_id) REFERENCES public.tracking_consents(id);


--
-- Name: trade_rules trade_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trade_rules
    ADD CONSTRAINT trade_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: trade_rules trade_rules_lane_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trade_rules
    ADD CONSTRAINT trade_rules_lane_id_fkey FOREIGN KEY (lane_id) REFERENCES public.logistics_lanes(id);


--
-- Name: trades_diagnostic_address_private trades_diagnostic_address_private_diagnostic_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_diagnostic_address_private
    ADD CONSTRAINT trades_diagnostic_address_private_diagnostic_request_id_fkey FOREIGN KEY (diagnostic_request_id) REFERENCES public.trades_diagnostic_requests(id) ON DELETE CASCADE;


--
-- Name: trades_diagnostic_requests trades_diagnostic_requests_assigned_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_diagnostic_requests
    ADD CONSTRAINT trades_diagnostic_requests_assigned_helper_id_fkey FOREIGN KEY (assigned_helper_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: trades_diagnostic_requests trades_diagnostic_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_diagnostic_requests
    ADD CONSTRAINT trades_diagnostic_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: trades_diagnostic_requests trades_diagnostic_requests_linked_quote_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_diagnostic_requests
    ADD CONSTRAINT trades_diagnostic_requests_linked_quote_id_fkey FOREIGN KEY (linked_quote_id) REFERENCES public.business_quotes(id) ON DELETE SET NULL;


--
-- Name: trades_diagnostic_requests trades_diagnostic_requests_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_diagnostic_requests
    ADD CONSTRAINT trades_diagnostic_requests_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: trades_operation_settings trades_operation_settings_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_operation_settings
    ADD CONSTRAINT trades_operation_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: trades_service_recommendations trades_service_recommendations_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_service_recommendations
    ADD CONSTRAINT trades_service_recommendations_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: trades_service_recommendations trades_service_recommendations_diagnostic_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_service_recommendations
    ADD CONSTRAINT trades_service_recommendations_diagnostic_request_id_fkey FOREIGN KEY (diagnostic_request_id) REFERENCES public.trades_diagnostic_requests(id) ON DELETE CASCADE;


--
-- Name: trades_service_recommendations trades_service_recommendations_quote_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_service_recommendations
    ADD CONSTRAINT trades_service_recommendations_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES public.business_quotes(id) ON DELETE SET NULL;


--
-- Name: trades_trust_records trades_trust_records_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_trust_records
    ADD CONSTRAINT trades_trust_records_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: translation_cache_content_envelopes translation_cache_content_envelopes_translation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_cache_content_envelopes
    ADD CONSTRAINT translation_cache_content_envelopes_translation_id_fkey FOREIGN KEY (translation_id) REFERENCES public.translations(id) ON DELETE CASCADE;


--
-- Name: translation_jobs translation_jobs_glossary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_jobs
    ADD CONSTRAINT translation_jobs_glossary_id_fkey FOREIGN KEY (glossary_id) REFERENCES public.glossaries(id) ON DELETE SET NULL;


--
-- Name: translation_jobs translation_jobs_requester_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_jobs
    ADD CONSTRAINT translation_jobs_requester_user_id_fkey FOREIGN KEY (requester_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: translation_jobs translation_jobs_source_language_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_jobs
    ADD CONSTRAINT translation_jobs_source_language_code_fkey FOREIGN KEY (source_language_code) REFERENCES public.languages(code) ON DELETE SET NULL;


--
-- Name: translation_jobs translation_jobs_target_language_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_jobs
    ADD CONSTRAINT translation_jobs_target_language_code_fkey FOREIGN KEY (target_language_code) REFERENCES public.languages(code) ON DELETE RESTRICT;


--
-- Name: translation_request_content_envelopes translation_request_content_envelopes_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_request_content_envelopes
    ADD CONSTRAINT translation_request_content_envelopes_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.translation_requests(id) ON DELETE CASCADE;


--
-- Name: translation_requests translation_requests_glossary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_requests
    ADD CONSTRAINT translation_requests_glossary_id_fkey FOREIGN KEY (glossary_id) REFERENCES public.glossaries(id) ON DELETE SET NULL;


--
-- Name: translation_requests translation_requests_requester_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_requests
    ADD CONSTRAINT translation_requests_requester_user_id_fkey FOREIGN KEY (requester_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: translation_requests translation_requests_source_language_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_requests
    ADD CONSTRAINT translation_requests_source_language_code_fkey FOREIGN KEY (source_language_code) REFERENCES public.languages(code) ON DELETE SET NULL;


--
-- Name: translation_requests translation_requests_target_language_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_requests
    ADD CONSTRAINT translation_requests_target_language_code_fkey FOREIGN KEY (target_language_code) REFERENCES public.languages(code) ON DELETE SET NULL;


--
-- Name: translations translations_glossary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translations
    ADD CONSTRAINT translations_glossary_id_fkey FOREIGN KEY (glossary_id) REFERENCES public.glossaries(id) ON DELETE SET NULL;


--
-- Name: translations translations_source_language_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translations
    ADD CONSTRAINT translations_source_language_code_fkey FOREIGN KEY (source_language_code) REFERENCES public.languages(code) ON DELETE RESTRICT;


--
-- Name: translations translations_target_language_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translations
    ADD CONSTRAINT translations_target_language_code_fkey FOREIGN KEY (target_language_code) REFERENCES public.languages(code) ON DELETE RESTRICT;


--
-- Name: translations translations_translation_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translations
    ADD CONSTRAINT translations_translation_request_id_fkey FOREIGN KEY (translation_request_id) REFERENCES public.translation_requests(id) ON DELETE SET NULL;


--
-- Name: treasury_accounts treasury_accounts_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_accounts
    ADD CONSTRAINT treasury_accounts_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.treasury_entities(id) ON DELETE CASCADE;


--
-- Name: treasury_journal_entries treasury_journal_entries_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_journal_entries
    ADD CONSTRAINT treasury_journal_entries_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: treasury_journal_entries treasury_journal_entries_credit_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_journal_entries
    ADD CONSTRAINT treasury_journal_entries_credit_account_id_fkey FOREIGN KEY (credit_account_id) REFERENCES public.treasury_accounts(id) ON DELETE RESTRICT;


--
-- Name: treasury_journal_entries treasury_journal_entries_debit_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_journal_entries
    ADD CONSTRAINT treasury_journal_entries_debit_account_id_fkey FOREIGN KEY (debit_account_id) REFERENCES public.treasury_accounts(id) ON DELETE RESTRICT;


--
-- Name: treasury_journal_entries treasury_journal_entries_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_journal_entries
    ADD CONSTRAINT treasury_journal_entries_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.treasury_entities(id) ON DELETE CASCADE;


--
-- Name: treasury_journal_entries treasury_journal_entries_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_journal_entries
    ADD CONSTRAINT treasury_journal_entries_period_id_fkey FOREIGN KEY (period_id) REFERENCES public.treasury_periods(id) ON DELETE RESTRICT;


--
-- Name: treasury_periods treasury_periods_closed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_periods
    ADD CONSTRAINT treasury_periods_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: treasury_periods treasury_periods_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_periods
    ADD CONSTRAINT treasury_periods_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.treasury_entities(id) ON DELETE CASCADE;


--
-- Name: two_factor_audit_log two_factor_audit_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.two_factor_audit_log
    ADD CONSTRAINT two_factor_audit_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_blocks user_blocks_blocked_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT user_blocks_blocked_id_fkey FOREIGN KEY (blocked_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_blocks user_blocks_blocker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT user_blocks_blocker_id_fkey FOREIGN KEY (blocker_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_consents user_consents_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_consents
    ADD CONSTRAINT user_consents_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_contact_successor_indexes user_contact_successor_indexes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_contact_successor_indexes
    ADD CONSTRAINT user_contact_successor_indexes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: user_guide_completions user_guide_completions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_guide_completions
    ADD CONSTRAINT user_guide_completions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_home_address_private user_home_address_private_home_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_home_address_private
    ADD CONSTRAINT user_home_address_private_home_id_fkey FOREIGN KEY (home_id) REFERENCES public.user_homes(id) ON DELETE CASCADE;


--
-- Name: user_homes user_homes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_homes
    ADD CONSTRAINT user_homes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_impersonation_log user_impersonation_log_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_impersonation_log
    ADD CONSTRAINT user_impersonation_log_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_impersonation_log user_impersonation_log_target_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_impersonation_log
    ADD CONSTRAINT user_impersonation_log_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_interest_profiles user_interest_profiles_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_interest_profiles
    ADD CONSTRAINT user_interest_profiles_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: user_interest_profiles user_interest_profiles_postal_ref_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_interest_profiles
    ADD CONSTRAINT user_interest_profiles_postal_ref_fkey FOREIGN KEY (postal_ref) REFERENCES public.geo_postal_centroids(id);


--
-- Name: user_interest_profiles user_interest_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_interest_profiles
    ADD CONSTRAINT user_interest_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_last_login_ip_private user_last_login_ip_private_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_last_login_ip_private
    ADD CONSTRAINT user_last_login_ip_private_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_legacy_background_identity user_legacy_background_identity_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_legacy_background_identity
    ADD CONSTRAINT user_legacy_background_identity_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_legal_acceptances user_legal_acceptances_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_legal_acceptances
    ADD CONSTRAINT user_legal_acceptances_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.legal_documents(id);


--
-- Name: user_legal_acceptances_latest user_legal_acceptances_latest_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_legal_acceptances_latest
    ADD CONSTRAINT user_legal_acceptances_latest_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.legal_documents(id);


--
-- Name: user_legal_acceptances_latest user_legal_acceptances_latest_user_id_document_id_version__fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_legal_acceptances_latest
    ADD CONSTRAINT user_legal_acceptances_latest_user_id_document_id_version__fkey FOREIGN KEY (user_id, document_id, version_number) REFERENCES public.user_legal_acceptances(user_id, document_id, version_number);


--
-- Name: user_legal_acceptances_latest user_legal_acceptances_latest_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_legal_acceptances_latest
    ADD CONSTRAINT user_legal_acceptances_latest_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_legal_acceptances user_legal_acceptances_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_legal_acceptances
    ADD CONSTRAINT user_legal_acceptances_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_login_history user_login_history_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_login_history
    ADD CONSTRAINT user_login_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_passkey_challenges user_passkey_challenges_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_passkey_challenges
    ADD CONSTRAINT user_passkey_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_passkeys user_passkeys_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_passkeys
    ADD CONSTRAINT user_passkeys_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_profile_street_private user_profile_street_private_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_profile_street_private
    ADD CONSTRAINT user_profile_street_private_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: user_reports user_reports_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_reports
    ADD CONSTRAINT user_reports_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.tool_rentals_bookings(id) ON DELETE SET NULL;


--
-- Name: user_reports user_reports_reported_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_reports
    ADD CONSTRAINT user_reports_reported_user_id_fkey FOREIGN KEY (reported_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_reports user_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_reports
    ADD CONSTRAINT user_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_reputation_scores user_reputation_scores_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_reputation_scores
    ADD CONSTRAINT user_reputation_scores_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_restrictions user_restrictions_enforcement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_restrictions
    ADD CONSTRAINT user_restrictions_enforcement_id_fkey FOREIGN KEY (enforcement_id) REFERENCES public.enforcement_actions(id) ON DELETE SET NULL;


--
-- Name: user_restrictions user_restrictions_issued_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_restrictions
    ADD CONSTRAINT user_restrictions_issued_by_id_fkey FOREIGN KEY (issued_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: user_restrictions user_restrictions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_restrictions
    ADD CONSTRAINT user_restrictions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_skills user_skills_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_skills
    ADD CONSTRAINT user_skills_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_tool_favorites user_tool_favorites_tool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_tool_favorites
    ADD CONSTRAINT user_tool_favorites_tool_id_fkey FOREIGN KEY (tool_id) REFERENCES public.tool_rentals(id) ON DELETE CASCADE;


--
-- Name: user_tool_favorites user_tool_favorites_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_tool_favorites
    ADD CONSTRAINT user_tool_favorites_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_vehicles user_vehicles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_vehicles
    ADD CONSTRAINT user_vehicles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_verification_records user_verification_records_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_verification_records
    ADD CONSTRAINT user_verification_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: user_verification_records user_verification_records_verified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_verification_records
    ADD CONSTRAINT user_verification_records_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES public.users(id);


--
-- Name: user_workspace_contexts user_workspace_contexts_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_workspace_contexts
    ADD CONSTRAINT user_workspace_contexts_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: user_workspace_contexts user_workspace_contexts_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_workspace_contexts
    ADD CONSTRAINT user_workspace_contexts_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.business_members(id) ON DELETE SET NULL;


--
-- Name: user_workspace_contexts user_workspace_contexts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_workspace_contexts
    ADD CONSTRAINT user_workspace_contexts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE SET NULL;


--
-- Name: user_workspace_contexts user_workspace_contexts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_workspace_contexts
    ADD CONSTRAINT user_workspace_contexts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: users users_banned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_banned_by_fkey FOREIGN KEY (banned_by) REFERENCES public.users(id);


--
-- Name: users users_deletion_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_deletion_admin_id_fkey FOREIGN KEY (deletion_admin_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: users users_referred_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_referred_by_fkey FOREIGN KEY (referred_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: users users_restricted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_restricted_by_fkey FOREIGN KEY (restricted_by) REFERENCES public.users(id);


--
-- Name: users users_suspended_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_suspended_by_fkey FOREIGN KEY (suspended_by) REFERENCES public.users(id);


--
-- Name: vehicle_plate_successor_indexes vehicle_plate_successor_indexes_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.vehicle_plate_successor_indexes
    ADD CONSTRAINT vehicle_plate_successor_indexes_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.delivery_vehicles(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: verification_event_ledger verification_event_ledger_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verification_event_ledger
    ADD CONSTRAINT verification_event_ledger_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: verify_audit_log verify_audit_log_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_audit_log
    ADD CONSTRAINT verify_audit_log_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: verify_audit_log verify_audit_log_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_audit_log
    ADD CONSTRAINT verify_audit_log_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.verify_identities(id) ON DELETE SET NULL;


--
-- Name: verify_audit_log verify_audit_log_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_audit_log
    ADD CONSTRAINT verify_audit_log_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.verify_tenants(id) ON DELETE SET NULL;


--
-- Name: verify_audit_tenant_name_private verify_audit_tenant_name_private_audit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_audit_tenant_name_private
    ADD CONSTRAINT verify_audit_tenant_name_private_audit_id_fkey FOREIGN KEY (audit_id) REFERENCES public.verify_audit_log(id) ON DELETE CASCADE;


--
-- Name: verify_config verify_config_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_config
    ADD CONSTRAINT verify_config_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: verify_consent_receipts verify_consent_receipts_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_consent_receipts
    ADD CONSTRAINT verify_consent_receipts_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.verify_identities(id) ON DELETE CASCADE;


--
-- Name: verify_credentials verify_credentials_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_credentials
    ADD CONSTRAINT verify_credentials_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.verify_identities(id) ON DELETE CASCADE;


--
-- Name: verify_credentials verify_credentials_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_credentials
    ADD CONSTRAINT verify_credentials_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE SET NULL;


--
-- Name: verify_deletion_receipts verify_deletion_receipts_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_deletion_receipts
    ADD CONSTRAINT verify_deletion_receipts_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.verify_identities(id) ON DELETE CASCADE;


--
-- Name: verify_embeddings verify_embeddings_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_embeddings
    ADD CONSTRAINT verify_embeddings_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.verify_identities(id) ON DELETE CASCADE;


--
-- Name: verify_embeddings verify_embeddings_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_embeddings
    ADD CONSTRAINT verify_embeddings_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.verify_tenants(id) ON DELETE CASCADE;


--
-- Name: verify_enrollment_sessions verify_enrollment_sessions_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_enrollment_sessions
    ADD CONSTRAINT verify_enrollment_sessions_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: verify_enrollment_sessions verify_enrollment_sessions_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_enrollment_sessions
    ADD CONSTRAINT verify_enrollment_sessions_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.verify_identities(id) ON DELETE SET NULL;


--
-- Name: verify_enrollment_sessions verify_enrollment_sessions_sponsor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_enrollment_sessions
    ADD CONSTRAINT verify_enrollment_sessions_sponsor_user_id_fkey FOREIGN KEY (sponsor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: verify_enrollment_sessions verify_enrollment_sessions_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_enrollment_sessions
    ADD CONSTRAINT verify_enrollment_sessions_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE SET NULL;


--
-- Name: verify_enrollment_sessions verify_enrollment_sessions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_enrollment_sessions
    ADD CONSTRAINT verify_enrollment_sessions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.verify_tenants(id) ON DELETE SET NULL;


--
-- Name: verify_events verify_events_consent_receipt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_events
    ADD CONSTRAINT verify_events_consent_receipt_id_fkey FOREIGN KEY (consent_receipt_id) REFERENCES public.verify_consent_receipts(id) ON DELETE SET NULL;


--
-- Name: verify_events verify_events_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_events
    ADD CONSTRAINT verify_events_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.verify_identities(id) ON DELETE SET NULL;


--
-- Name: verify_events verify_events_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_events
    ADD CONSTRAINT verify_events_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.verify_tenants(id) ON DELETE SET NULL;


--
-- Name: verify_identities verify_identities_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_identities
    ADD CONSTRAINT verify_identities_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE SET NULL;


--
-- Name: verify_identities verify_identities_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_identities
    ADD CONSTRAINT verify_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: verify_print_jobs verify_print_jobs_credential_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_print_jobs
    ADD CONSTRAINT verify_print_jobs_credential_id_fkey FOREIGN KEY (credential_id) REFERENCES public.verify_credentials(id) ON DELETE CASCADE;


--
-- Name: verify_print_jobs verify_print_jobs_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_print_jobs
    ADD CONSTRAINT verify_print_jobs_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.verify_identities(id) ON DELETE CASCADE;


--
-- Name: verify_print_jobs verify_print_jobs_printed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_print_jobs
    ADD CONSTRAINT verify_print_jobs_printed_by_fkey FOREIGN KEY (printed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: verify_print_jobs verify_print_jobs_reissue_of_credential_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_print_jobs
    ADD CONSTRAINT verify_print_jobs_reissue_of_credential_id_fkey FOREIGN KEY (reissue_of_credential_id) REFERENCES public.verify_credentials(id) ON DELETE SET NULL;


--
-- Name: verify_print_jobs verify_print_jobs_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_print_jobs
    ADD CONSTRAINT verify_print_jobs_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: verify_print_jobs verify_print_jobs_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_print_jobs
    ADD CONSTRAINT verify_print_jobs_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE SET NULL;


--
-- Name: verify_provider_sessions verify_provider_sessions_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_provider_sessions
    ADD CONSTRAINT verify_provider_sessions_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.verify_events(id) ON DELETE SET NULL;


--
-- Name: verify_provider_sessions verify_provider_sessions_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_provider_sessions
    ADD CONSTRAINT verify_provider_sessions_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.verify_identities(id) ON DELETE SET NULL;


--
-- Name: verify_provider_sessions verify_provider_sessions_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_provider_sessions
    ADD CONSTRAINT verify_provider_sessions_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE SET NULL;


--
-- Name: verify_provider_sessions verify_provider_sessions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_provider_sessions
    ADD CONSTRAINT verify_provider_sessions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.verify_tenants(id) ON DELETE CASCADE;


--
-- Name: verify_recovery_requests verify_recovery_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_recovery_requests
    ADD CONSTRAINT verify_recovery_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: verify_recovery_requests verify_recovery_requests_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_recovery_requests
    ADD CONSTRAINT verify_recovery_requests_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.verify_identities(id) ON DELETE CASCADE;


--
-- Name: verify_recovery_requests verify_recovery_requests_requester_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_recovery_requests
    ADD CONSTRAINT verify_recovery_requests_requester_user_id_fkey FOREIGN KEY (requester_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: verify_recovery_requests verify_recovery_requests_trusted_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_recovery_requests
    ADD CONSTRAINT verify_recovery_requests_trusted_user_id_fkey FOREIGN KEY (trusted_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: verify_review_queue verify_review_queue_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_review_queue
    ADD CONSTRAINT verify_review_queue_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: verify_review_queue verify_review_queue_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_review_queue
    ADD CONSTRAINT verify_review_queue_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.verify_identities(id) ON DELETE SET NULL;


--
-- Name: verify_review_queue verify_review_queue_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_review_queue
    ADD CONSTRAINT verify_review_queue_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.verify_tenants(id) ON DELETE CASCADE;


--
-- Name: verify_tenant_keys verify_tenant_keys_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_tenant_keys
    ADD CONSTRAINT verify_tenant_keys_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.verify_tenants(id) ON DELETE CASCADE;


--
-- Name: verify_tenants verify_tenants_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_tenants
    ADD CONSTRAINT verify_tenants_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: verify_tier_events verify_tier_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_tier_events
    ADD CONSTRAINT verify_tier_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: verify_tier_events verify_tier_events_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_tier_events
    ADD CONSTRAINT verify_tier_events_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.verify_identities(id) ON DELETE CASCADE;


--
-- Name: verify_trusted_persons verify_trusted_persons_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_trusted_persons
    ADD CONSTRAINT verify_trusted_persons_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.verify_identities(id) ON DELETE CASCADE;


--
-- Name: verify_trusted_persons verify_trusted_persons_trusted_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_trusted_persons
    ADD CONSTRAINT verify_trusted_persons_trusted_user_id_fkey FOREIGN KEY (trusted_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: verify_webhook_deliveries verify_webhook_deliveries_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_webhook_deliveries
    ADD CONSTRAINT verify_webhook_deliveries_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.verify_events(id) ON DELETE SET NULL;


--
-- Name: verify_webhook_deliveries verify_webhook_deliveries_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_webhook_deliveries
    ADD CONSTRAINT verify_webhook_deliveries_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.verify_provider_sessions(id) ON DELETE SET NULL;


--
-- Name: verify_webhook_deliveries verify_webhook_deliveries_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_webhook_deliveries
    ADD CONSTRAINT verify_webhook_deliveries_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.verify_tenants(id) ON DELETE CASCADE;


--
-- Name: w9_address_private w9_address_private_w9_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.w9_address_private
    ADD CONSTRAINT w9_address_private_w9_record_id_fkey FOREIGN KEY (w9_record_id) REFERENCES public.w9_records(id) ON DELETE CASCADE;


--
-- Name: w9_ip_audit_private w9_ip_audit_private_w9_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.w9_ip_audit_private
    ADD CONSTRAINT w9_ip_audit_private_w9_record_id_fkey FOREIGN KEY (w9_record_id) REFERENCES public.w9_records(id) ON DELETE CASCADE;


--
-- Name: w9_records w9_records_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.w9_records
    ADD CONSTRAINT w9_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: waitlist_notifications waitlist_notifications_waitlist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.waitlist_notifications
    ADD CONSTRAINT waitlist_notifications_waitlist_id_fkey FOREIGN KEY (waitlist_id) REFERENCES public.appointment_waitlist(id) ON DELETE CASCADE;


--
-- Name: warehouses warehouses_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.warehouses
    ADD CONSTRAINT warehouses_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: webhook_delivery_log webhook_delivery_log_webhook_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.webhook_delivery_log
    ADD CONSTRAINT webhook_delivery_log_webhook_id_fkey FOREIGN KEY (webhook_id) REFERENCES public.business_webhooks(id) ON DELETE CASCADE;


--
-- Name: wholesale_joins wholesale_joins_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wholesale_joins
    ADD CONSTRAINT wholesale_joins_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.wholesale_listings(id) ON DELETE CASCADE;


--
-- Name: wholesale_joins wholesale_joins_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wholesale_joins
    ADD CONSTRAINT wholesale_joins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: wms_asn_lines wms_asn_lines_asn_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_asn_lines
    ADD CONSTRAINT wms_asn_lines_asn_id_custody_id_fkey FOREIGN KEY (asn_id, custody_id) REFERENCES public.wms_asns(id, custody_id);


--
-- Name: wms_asn_lines wms_asn_lines_sku_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_asn_lines
    ADD CONSTRAINT wms_asn_lines_sku_id_custody_id_fkey FOREIGN KEY (sku_id, custody_id) REFERENCES public.wms_skus(id, custody_id);


--
-- Name: wms_asns wms_asns_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_asns
    ADD CONSTRAINT wms_asns_id_custody_id_fkey FOREIGN KEY (id, custody_id) REFERENCES public.wms_operations(id, custody_id);


--
-- Name: wms_assignments wms_assignments_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_assignments
    ADD CONSTRAINT wms_assignments_custody_id_fkey FOREIGN KEY (custody_id) REFERENCES public.wms_custodies(id);


--
-- Name: wms_assignments wms_assignments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_assignments
    ADD CONSTRAINT wms_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: wms_items wms_base_exists; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_items
    ADD CONSTRAINT wms_base_exists FOREIGN KEY (id, tenant_id, client_id, base_uom) REFERENCES public.wms_uoms(item_id, tenant_id, client_id, code) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: wms_bins wms_bins_custody_id_warehouse_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_bins
    ADD CONSTRAINT wms_bins_custody_id_warehouse_id_fkey FOREIGN KEY (custody_id, warehouse_id) REFERENCES public.wms_custodies(id, warehouse_id);


--
-- Name: wms_bins wms_bins_zone_id_custody_id_zone_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_bins
    ADD CONSTRAINT wms_bins_zone_id_custody_id_zone_code_fkey FOREIGN KEY (zone_id, custody_id, zone_code) REFERENCES public.wms_zones(id, custody_id, code);


--
-- Name: wms_clients wms_clients_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_clients
    ADD CONSTRAINT wms_clients_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id);


--
-- Name: wms_clients wms_clients_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_clients
    ADD CONSTRAINT wms_clients_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.wms_tenants(id);


--
-- Name: wms_connection_items wms_connection_items_connection_id_custody_id_provider_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_connection_items
    ADD CONSTRAINT wms_connection_items_connection_id_custody_id_provider_fkey FOREIGN KEY (connection_id, custody_id, provider) REFERENCES public.wms_connections(id, custody_id, provider);


--
-- Name: wms_connection_items wms_connection_items_sku_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_connection_items
    ADD CONSTRAINT wms_connection_items_sku_id_custody_id_fkey FOREIGN KEY (sku_id, custody_id) REFERENCES public.wms_skus(id, custody_id);


--
-- Name: wms_connections wms_connections_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_connections
    ADD CONSTRAINT wms_connections_custody_id_fkey FOREIGN KEY (custody_id) REFERENCES public.wms_custodies(id);


--
-- Name: wms_connections wms_connections_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_connections
    ADD CONSTRAINT wms_connections_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id);


--
-- Name: wms_count_cancellations wms_count_cancellations_count_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_count_cancellations
    ADD CONSTRAINT wms_count_cancellations_count_id_custody_id_fkey FOREIGN KEY (count_id, custody_id) REFERENCES public.wms_counts(id, custody_id);


--
-- Name: wms_count_cancellations wms_count_cancellations_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_count_cancellations
    ADD CONSTRAINT wms_count_cancellations_id_custody_id_fkey FOREIGN KEY (id, custody_id) REFERENCES public.wms_operations(id, custody_id);


--
-- Name: wms_counts wms_counts_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_counts
    ADD CONSTRAINT wms_counts_id_custody_id_fkey FOREIGN KEY (id, custody_id) REFERENCES public.wms_operations(id, custody_id);


--
-- Name: wms_counts wms_counts_line_id_lpn_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_counts
    ADD CONSTRAINT wms_counts_line_id_lpn_id_custody_id_fkey FOREIGN KEY (line_id, lpn_id, custody_id) REFERENCES public.wms_receipt_lines(id, lpn_id, custody_id);


--
-- Name: wms_counts wms_counts_position_event_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_counts
    ADD CONSTRAINT wms_counts_position_event_fkey FOREIGN KEY (position_event) REFERENCES public.wms_movements(id);


--
-- Name: wms_custodies wms_custodies_tenant_id_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_custodies
    ADD CONSTRAINT wms_custodies_tenant_id_client_id_fkey FOREIGN KEY (tenant_id, client_id) REFERENCES public.wms_clients(tenant_id, id);


--
-- Name: wms_custodies wms_custodies_warehouse_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_custodies
    ADD CONSTRAINT wms_custodies_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.warehouses(id);


--
-- Name: wms_dispatch_grants wms_dispatch_grants_custody_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_dispatch_grants
    ADD CONSTRAINT wms_dispatch_grants_custody_id_user_id_fkey FOREIGN KEY (custody_id, user_id) REFERENCES public.wms_assignments(custody_id, user_id) ON DELETE CASCADE;


--
-- Name: wms_lpns wms_first_position; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_lpns
    ADD CONSTRAINT wms_first_position FOREIGN KEY (receipt_id, custody_id, id, receipt_kind) REFERENCES public.wms_movements(id, custody_id, lpn_id, kind) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: wms_inbound_windows wms_inbound_windows_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_inbound_windows
    ADD CONSTRAINT wms_inbound_windows_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: wms_inbound_windows wms_inbound_windows_asn_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_inbound_windows
    ADD CONSTRAINT wms_inbound_windows_asn_id_custody_id_fkey FOREIGN KEY (asn_id, custody_id) REFERENCES public.wms_asns(id, custody_id);


--
-- Name: wms_integration_documents wms_integration_documents_connection_id_custody_id_provide_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_documents
    ADD CONSTRAINT wms_integration_documents_connection_id_custody_id_provide_fkey FOREIGN KEY (connection_id, custody_id, provider) REFERENCES public.wms_connections(id, custody_id, provider);


--
-- Name: wms_integration_exports wms_integration_exports_connection_id_custody_id_provider_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_exports
    ADD CONSTRAINT wms_integration_exports_connection_id_custody_id_provider_fkey FOREIGN KEY (connection_id, custody_id, provider) REFERENCES public.wms_connections(id, custody_id, provider);


--
-- Name: wms_integration_exports wms_integration_exports_source_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_exports
    ADD CONSTRAINT wms_integration_exports_source_id_custody_id_fkey FOREIGN KEY (source_id, custody_id) REFERENCES public.wms_operations(id, custody_id);


--
-- Name: wms_integration_exports wms_integration_exports_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_exports
    ADD CONSTRAINT wms_integration_exports_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.wms_outbox(event_id);


--
-- Name: wms_integration_lines wms_integration_lines_connection_id_custody_id_external_it_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_lines
    ADD CONSTRAINT wms_integration_lines_connection_id_custody_id_external_it_fkey FOREIGN KEY (connection_id, custody_id, external_item, sku_id) REFERENCES public.wms_connection_items(connection_id, custody_id, external_item, sku_id);


--
-- Name: wms_integration_lines wms_integration_lines_document_id_connection_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_lines
    ADD CONSTRAINT wms_integration_lines_document_id_connection_id_custody_id_fkey FOREIGN KEY (document_id, connection_id, custody_id) REFERENCES public.wms_integration_documents(id, connection_id, custody_id);


--
-- Name: wms_integration_receipts wms_integration_receipts_document_id_connection_id_custody_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_receipts
    ADD CONSTRAINT wms_integration_receipts_document_id_connection_id_custody_fkey FOREIGN KEY (document_id, connection_id, custody_id) REFERENCES public.wms_integration_documents(id, connection_id, custody_id);


--
-- Name: wms_items wms_items_tenant_id_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_items
    ADD CONSTRAINT wms_items_tenant_id_client_id_fkey FOREIGN KEY (tenant_id, client_id) REFERENCES public.wms_clients(tenant_id, id);


--
-- Name: wms_items wms_items_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_items
    ADD CONSTRAINT wms_items_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.business_product_variants(id);


--
-- Name: wms_lpns wms_lpns_asn_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_lpns
    ADD CONSTRAINT wms_lpns_asn_id_custody_id_fkey FOREIGN KEY (asn_id, custody_id) REFERENCES public.wms_asns(id, custody_id);


--
-- Name: wms_lpns wms_lpns_custody_id_policy_version_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_lpns
    ADD CONSTRAINT wms_lpns_custody_id_policy_version_fkey FOREIGN KEY (custody_id, policy_version) REFERENCES public.wms_policies(custody_id, version);


--
-- Name: wms_movements wms_movements_adjustment_line_lpn_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_adjustment_line_lpn_id_custody_id_fkey FOREIGN KEY (adjustment_line, lpn_id, custody_id) REFERENCES public.wms_receipt_lines(id, lpn_id, custody_id);


--
-- Name: wms_movements wms_movements_command_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_command_id_custody_id_fkey FOREIGN KEY (command_id, custody_id) REFERENCES public.wms_operations(id, custody_id);


--
-- Name: wms_movements wms_movements_count_id_adjustment_line_lpn_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_count_id_adjustment_line_lpn_id_custody_id_fkey FOREIGN KEY (count_id, adjustment_line, lpn_id, custody_id) REFERENCES public.wms_counts(id, line_id, lpn_id, custody_id);


--
-- Name: wms_movements wms_movements_destination_bin_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_destination_bin_custody_id_fkey FOREIGN KEY (destination_bin, custody_id) REFERENCES public.wms_bins(id, custody_id);


--
-- Name: wms_movements wms_movements_id_custody_id_kind_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_id_custody_id_kind_fkey FOREIGN KEY (id, custody_id, kind) REFERENCES public.wms_operations(id, custody_id, kind);


--
-- Name: wms_movements wms_movements_line_id_lpn_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_line_id_lpn_id_custody_id_fkey FOREIGN KEY (line_id, lpn_id, custody_id) REFERENCES public.wms_receipt_lines(id, lpn_id, custody_id);


--
-- Name: wms_movements wms_movements_lpn_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_lpn_id_custody_id_fkey FOREIGN KEY (lpn_id, custody_id) REFERENCES public.wms_lpns(id, custody_id);


--
-- Name: wms_movements wms_movements_reservation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_reservation_id_fkey FOREIGN KEY (reservation_id) REFERENCES public.wms_movements(id);


--
-- Name: wms_movements wms_movements_source_bin_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_source_bin_custody_id_fkey FOREIGN KEY (source_bin, custody_id) REFERENCES public.wms_bins(id, custody_id);


--
-- Name: wms_movements wms_movements_task_id_custody_id_lpn_id_dispatch_line_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_task_id_custody_id_lpn_id_dispatch_line_fkey FOREIGN KEY (task_id, custody_id, lpn_id, dispatch_line) REFERENCES public.wms_pick_tasks(id, custody_id, lpn_id, receipt_line);


--
-- Name: wms_observations wms_observations_count_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_observations
    ADD CONSTRAINT wms_observations_count_id_custody_id_fkey FOREIGN KEY (count_id, custody_id) REFERENCES public.wms_counts(id, custody_id);


--
-- Name: wms_observations wms_observations_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_observations
    ADD CONSTRAINT wms_observations_id_custody_id_fkey FOREIGN KEY (id, custody_id) REFERENCES public.wms_operations(id, custody_id);


--
-- Name: wms_operations wms_operations_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_operations
    ADD CONSTRAINT wms_operations_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: wms_operations wms_operations_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_operations
    ADD CONSTRAINT wms_operations_custody_id_fkey FOREIGN KEY (custody_id) REFERENCES public.wms_custodies(id);


--
-- Name: wms_out_lines wms_out_lines_order_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_lines
    ADD CONSTRAINT wms_out_lines_order_id_custody_id_fkey FOREIGN KEY (order_id, custody_id) REFERENCES public.wms_out_orders(id, custody_id);


--
-- Name: wms_out_lines wms_out_lines_sku_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_lines
    ADD CONSTRAINT wms_out_lines_sku_id_custody_id_fkey FOREIGN KEY (sku_id, custody_id) REFERENCES public.wms_skus(id, custody_id);


--
-- Name: wms_out_orders wms_out_orders_custody_id_policy_version_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_orders
    ADD CONSTRAINT wms_out_orders_custody_id_policy_version_fkey FOREIGN KEY (custody_id, policy_version) REFERENCES public.wms_policies(custody_id, version);


--
-- Name: wms_out_orders wms_out_orders_import_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_orders
    ADD CONSTRAINT wms_out_orders_import_id_custody_id_fkey FOREIGN KEY (import_id, custody_id) REFERENCES public.wms_operations(id, custody_id);


--
-- Name: wms_out_steps wms_out_steps_command_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_steps
    ADD CONSTRAINT wms_out_steps_command_id_custody_id_fkey FOREIGN KEY (command_id, custody_id) REFERENCES public.wms_operations(id, custody_id);


--
-- Name: wms_out_steps wms_out_steps_order_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_steps
    ADD CONSTRAINT wms_out_steps_order_id_custody_id_fkey FOREIGN KEY (order_id, custody_id) REFERENCES public.wms_out_orders(id, custody_id);


--
-- Name: wms_out_steps wms_out_steps_stage_bin_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_steps
    ADD CONSTRAINT wms_out_steps_stage_bin_custody_id_fkey FOREIGN KEY (stage_bin, custody_id) REFERENCES public.wms_bins(id, custody_id);


--
-- Name: wms_outbox wms_outbox_custody_id_tenant_id_client_id_warehouse_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_outbox
    ADD CONSTRAINT wms_outbox_custody_id_tenant_id_client_id_warehouse_id_fkey FOREIGN KEY (custody_id, tenant_id, client_id, warehouse_id) REFERENCES public.wms_custodies(id, tenant_id, client_id, warehouse_id);


--
-- Name: wms_outbox wms_outbox_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_outbox
    ADD CONSTRAINT wms_outbox_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.wms_movements(id);


--
-- Name: wms_pick_tasks wms_pick_tasks_bin_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_pick_tasks
    ADD CONSTRAINT wms_pick_tasks_bin_id_custody_id_fkey FOREIGN KEY (bin_id, custody_id) REFERENCES public.wms_bins(id, custody_id);


--
-- Name: wms_pick_tasks wms_pick_tasks_id_custody_id_lpn_id_reserve_kind_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_pick_tasks
    ADD CONSTRAINT wms_pick_tasks_id_custody_id_lpn_id_reserve_kind_fkey FOREIGN KEY (id, custody_id, lpn_id, reserve_kind) REFERENCES public.wms_movements(id, custody_id, lpn_id, kind) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: wms_pick_tasks wms_pick_tasks_order_line_order_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_pick_tasks
    ADD CONSTRAINT wms_pick_tasks_order_line_order_id_custody_id_fkey FOREIGN KEY (order_line, order_id, custody_id) REFERENCES public.wms_out_lines(id, order_id, custody_id);


--
-- Name: wms_pick_tasks wms_pick_tasks_receipt_line_lpn_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_pick_tasks
    ADD CONSTRAINT wms_pick_tasks_receipt_line_lpn_id_custody_id_fkey FOREIGN KEY (receipt_line, lpn_id, custody_id) REFERENCES public.wms_receipt_lines(id, lpn_id, custody_id);


--
-- Name: wms_pick_tasks wms_pick_tasks_wave_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_pick_tasks
    ADD CONSTRAINT wms_pick_tasks_wave_id_custody_id_fkey FOREIGN KEY (wave_id, custody_id) REFERENCES public.wms_waves(id, custody_id);


--
-- Name: wms_policies wms_policies_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_policies
    ADD CONSTRAINT wms_policies_custody_id_fkey FOREIGN KEY (custody_id) REFERENCES public.wms_custodies(id);


--
-- Name: wms_policies wms_policies_operation_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_policies
    ADD CONSTRAINT wms_policies_operation_id_custody_id_fkey FOREIGN KEY (operation_id, custody_id) REFERENCES public.wms_operations(id, custody_id);


--
-- Name: wms_policies wms_policies_stock_zone_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_policies
    ADD CONSTRAINT wms_policies_stock_zone_custody_id_fkey FOREIGN KEY (stock_zone, custody_id) REFERENCES public.wms_zones(id, custody_id);


--
-- Name: wms_portal_grants wms_portal_grants_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_portal_grants
    ADD CONSTRAINT wms_portal_grants_custody_id_fkey FOREIGN KEY (custody_id) REFERENCES public.wms_custodies(id);


--
-- Name: wms_portal_grants wms_portal_grants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_portal_grants
    ADD CONSTRAINT wms_portal_grants_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: wms_rate_cards wms_rate_cards_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_cards
    ADD CONSTRAINT wms_rate_cards_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: wms_rate_cards wms_rate_cards_draft_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_cards
    ADD CONSTRAINT wms_rate_cards_draft_id_custody_id_fkey FOREIGN KEY (draft_id, custody_id) REFERENCES public.wms_rate_drafts(id, custody_id);


--
-- Name: wms_rate_cards wms_rate_cards_pricing_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_cards
    ADD CONSTRAINT wms_rate_cards_pricing_rule_id_fkey FOREIGN KEY (pricing_rule_id) REFERENCES public.pricing_rules(id);


--
-- Name: wms_rate_drafts wms_rate_drafts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_drafts
    ADD CONSTRAINT wms_rate_drafts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: wms_rate_drafts wms_rate_drafts_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_drafts
    ADD CONSTRAINT wms_rate_drafts_custody_id_fkey FOREIGN KEY (custody_id) REFERENCES public.wms_custodies(id);


--
-- Name: wms_rate_reviewers wms_rate_reviewers_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_reviewers
    ADD CONSTRAINT wms_rate_reviewers_custody_id_fkey FOREIGN KEY (custody_id) REFERENCES public.wms_custodies(id);


--
-- Name: wms_rate_reviewers wms_rate_reviewers_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_reviewers
    ADD CONSTRAINT wms_rate_reviewers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: wms_receipt_lines wms_receipt_lines_custody_id_tenant_id_client_id_warehouse_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_receipt_lines
    ADD CONSTRAINT wms_receipt_lines_custody_id_tenant_id_client_id_warehouse_fkey FOREIGN KEY (custody_id, tenant_id, client_id, warehouse_id) REFERENCES public.wms_custodies(id, tenant_id, client_id, warehouse_id);


--
-- Name: wms_receipt_lines wms_receipt_lines_lpn_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_receipt_lines
    ADD CONSTRAINT wms_receipt_lines_lpn_id_custody_id_fkey FOREIGN KEY (lpn_id, custody_id) REFERENCES public.wms_lpns(id, custody_id);


--
-- Name: wms_receipt_lines wms_receipt_lines_sku_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_receipt_lines
    ADD CONSTRAINT wms_receipt_lines_sku_id_custody_id_fkey FOREIGN KEY (sku_id, custody_id) REFERENCES public.wms_skus(id, custody_id);


--
-- Name: wms_reconciliations wms_reconciliations_asn_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_reconciliations
    ADD CONSTRAINT wms_reconciliations_asn_id_custody_id_fkey FOREIGN KEY (asn_id, custody_id) REFERENCES public.wms_asns(id, custody_id);


--
-- Name: wms_reconciliations wms_reconciliations_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_reconciliations
    ADD CONSTRAINT wms_reconciliations_id_custody_id_fkey FOREIGN KEY (id, custody_id) REFERENCES public.wms_operations(id, custody_id);


--
-- Name: wms_receipt_lines wms_sealed_receipt; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_receipt_lines
    ADD CONSTRAINT wms_sealed_receipt FOREIGN KEY (operation_id, custody_id, lpn_id, kind) REFERENCES public.wms_movements(id, custody_id, lpn_id, kind) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: wms_skus wms_skus_custody_id_tenant_id_client_id_warehouse_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_skus
    ADD CONSTRAINT wms_skus_custody_id_tenant_id_client_id_warehouse_id_fkey FOREIGN KEY (custody_id, tenant_id, client_id, warehouse_id) REFERENCES public.wms_custodies(id, tenant_id, client_id, warehouse_id);


--
-- Name: wms_skus wms_skus_item_id_tenant_id_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_skus
    ADD CONSTRAINT wms_skus_item_id_tenant_id_client_id_fkey FOREIGN KEY (item_id, tenant_id, client_id) REFERENCES public.wms_items(id, tenant_id, client_id);


--
-- Name: wms_storage_contents wms_storage_contents_custody_id_storage_day_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_storage_contents
    ADD CONSTRAINT wms_storage_contents_custody_id_storage_day_fkey FOREIGN KEY (custody_id, storage_day) REFERENCES public.wms_storage_days(custody_id, storage_day);


--
-- Name: wms_storage_contents wms_storage_contents_line_id_lpn_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_storage_contents
    ADD CONSTRAINT wms_storage_contents_line_id_lpn_id_custody_id_fkey FOREIGN KEY (line_id, lpn_id, custody_id) REFERENCES public.wms_receipt_lines(id, lpn_id, custody_id);


--
-- Name: wms_storage_days wms_storage_days_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_storage_days
    ADD CONSTRAINT wms_storage_days_custody_id_fkey FOREIGN KEY (custody_id) REFERENCES public.wms_custodies(id);


--
-- Name: wms_tenants wms_tenants_operator_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_tenants
    ADD CONSTRAINT wms_tenants_operator_business_id_fkey FOREIGN KEY (operator_business_id) REFERENCES public.businesses(id);


--
-- Name: wms_unbilled wms_unbilled_card_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_unbilled
    ADD CONSTRAINT wms_unbilled_card_id_custody_id_fkey FOREIGN KEY (card_id, custody_id) REFERENCES public.wms_rate_cards(draft_id, custody_id);


--
-- Name: wms_unbilled wms_unbilled_custody_id_storage_day_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_unbilled
    ADD CONSTRAINT wms_unbilled_custody_id_storage_day_fkey FOREIGN KEY (custody_id, storage_day) REFERENCES public.wms_storage_days(custody_id, storage_day);


--
-- Name: wms_unbilled wms_unbilled_event_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_unbilled
    ADD CONSTRAINT wms_unbilled_event_id_custody_id_fkey FOREIGN KEY (event_id, custody_id) REFERENCES public.wms_operations(id, custody_id);


--
-- Name: wms_unbilled wms_unbilled_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_unbilled
    ADD CONSTRAINT wms_unbilled_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.wms_outbox(event_id);


--
-- Name: wms_uoms wms_uoms_item_id_tenant_id_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_uoms
    ADD CONSTRAINT wms_uoms_item_id_tenant_id_client_id_fkey FOREIGN KEY (item_id, tenant_id, client_id) REFERENCES public.wms_items(id, tenant_id, client_id);


--
-- Name: wms_waves wms_waves_id_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_waves
    ADD CONSTRAINT wms_waves_id_custody_id_fkey FOREIGN KEY (id, custody_id) REFERENCES public.wms_operations(id, custody_id);


--
-- Name: wms_zones wms_zones_custody_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_zones
    ADD CONSTRAINT wms_zones_custody_id_fkey FOREIGN KEY (custody_id) REFERENCES public.wms_custodies(id);


--
-- Name: work_agreement_change_orders work_agreement_change_orders_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_change_orders
    ADD CONSTRAINT work_agreement_change_orders_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.work_agreements(id) ON DELETE CASCADE;


--
-- Name: work_agreement_change_orders work_agreement_change_orders_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_change_orders
    ADD CONSTRAINT work_agreement_change_orders_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: work_agreement_change_orders work_agreement_change_orders_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_change_orders
    ADD CONSTRAINT work_agreement_change_orders_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: work_agreement_change_orders work_agreement_change_orders_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_change_orders
    ADD CONSTRAINT work_agreement_change_orders_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.work_agreement_versions(id) ON DELETE CASCADE;


--
-- Name: work_agreement_documents work_agreement_documents_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_documents
    ADD CONSTRAINT work_agreement_documents_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.work_agreements(id) ON DELETE CASCADE;


--
-- Name: work_agreement_documents work_agreement_documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_documents
    ADD CONSTRAINT work_agreement_documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: work_agreement_evidence work_agreement_evidence_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_evidence
    ADD CONSTRAINT work_agreement_evidence_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.work_agreements(id) ON DELETE CASCADE;


--
-- Name: work_agreement_evidence work_agreement_evidence_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_evidence
    ADD CONSTRAINT work_agreement_evidence_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: work_agreement_signatures work_agreement_signatures_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_signatures
    ADD CONSTRAINT work_agreement_signatures_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.work_agreements(id) ON DELETE CASCADE;


--
-- Name: work_agreement_signatures work_agreement_signatures_signer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_signatures
    ADD CONSTRAINT work_agreement_signatures_signer_id_fkey FOREIGN KEY (signer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: work_agreement_signatures work_agreement_signatures_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_signatures
    ADD CONSTRAINT work_agreement_signatures_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.work_agreement_versions(id) ON DELETE CASCADE;


--
-- Name: work_agreement_versions work_agreement_versions_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_versions
    ADD CONSTRAINT work_agreement_versions_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.work_agreements(id) ON DELETE CASCADE;


--
-- Name: work_agreement_versions work_agreement_versions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_versions
    ADD CONSTRAINT work_agreement_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: work_agreement_warranty_claims work_agreement_warranty_claims_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_warranty_claims
    ADD CONSTRAINT work_agreement_warranty_claims_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.work_agreements(id) ON DELETE CASCADE;


--
-- Name: work_agreement_warranty_claims work_agreement_warranty_claims_filed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_warranty_claims
    ADD CONSTRAINT work_agreement_warranty_claims_filed_by_fkey FOREIGN KEY (filed_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: work_agreement_warranty_claims work_agreement_warranty_claims_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_warranty_claims
    ADD CONSTRAINT work_agreement_warranty_claims_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: work_agreements work_agreements_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreements
    ADD CONSTRAINT work_agreements_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: work_agreements work_agreements_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreements
    ADD CONSTRAINT work_agreements_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: work_agreements work_agreements_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreements
    ADD CONSTRAINT work_agreements_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: writing_assistant_preferences writing_assistant_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.writing_assistant_preferences
    ADD CONSTRAINT writing_assistant_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: writing_assistant_settings writing_assistant_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.writing_assistant_settings
    ADD CONSTRAINT writing_assistant_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: writing_assistant_usage writing_assistant_usage_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.writing_assistant_usage
    ADD CONSTRAINT writing_assistant_usage_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: writing_style_guides writing_style_guides_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.writing_style_guides
    ADD CONSTRAINT writing_style_guides_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: writing_style_guides writing_style_guides_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.writing_style_guides
    ADD CONSTRAINT writing_style_guides_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: FUNCTION fence_business_invoice_payment_review(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.fence_business_invoice_payment_review() FROM PUBLIC;


--
-- Name: FUNCTION guard_clinic_recorded_operation_id(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.guard_clinic_recorded_operation_id() FROM PUBLIC;


--
-- Name: FUNCTION guard_pricing_scope_publication(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.guard_pricing_scope_publication() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_appointment_address_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_appointment_address_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_background_candidate_successor(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_background_candidate_successor() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_booking_update_email_successor(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_booking_update_email_successor() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_business_ein_successor(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_business_ein_successor() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_credit_bank_reference_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_credit_bank_reference_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_credit_card_shipping_address_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_credit_card_shipping_address_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_credit_payout_bank_code_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_credit_payout_bank_code_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_customer_policy_ip_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_customer_policy_ip_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_delivery_order_address_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_delivery_order_address_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_delivery_parent_stop_addresses(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_delivery_parent_stop_addresses() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_delivery_stop_address_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_delivery_stop_address_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_legal_acceptance_ip_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_legal_acceptance_ip_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_login_agreement_ip_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_login_agreement_ip_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_marketplace_order_shipping_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_marketplace_order_shipping_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_payout_reconciliation_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_payout_reconciliation_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_pending_registration_successor(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_pending_registration_successor() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_pooled_participant_destination_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_pooled_participant_destination_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_purchase_order_destination_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_purchase_order_destination_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_restaurant_location_rate_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_restaurant_location_rate_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_tool_terms_ip_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_tool_terms_ip_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_user_profile_street_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_user_profile_street_private() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_users_contact_successor(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_users_contact_successor() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_vehicle_plate_successor(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_vehicle_plate_successor() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_w9_ip_audit_private(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.invalidate_w9_ip_audit_private() FROM PUBLIC;


--
-- Name: FUNCTION record_support_conversation_lifecycle_event(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.record_support_conversation_lifecycle_event() FROM PUBLIC;


--
-- Name: FUNCTION reject_business_invoice_proof_use_mutation(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.reject_business_invoice_proof_use_mutation() FROM PUBLIC;


--
-- Name: FUNCTION require_business_invoice_proof_consume(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.require_business_invoice_proof_consume() FROM PUBLIC;


--
-- Name: FUNCTION set_admin_audit_hash_chain(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.set_admin_audit_hash_chain() FROM PUBLIC;


--
-- Name: FUNCTION set_oxsteed_credit_audit_event_hash(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.set_oxsteed_credit_audit_event_hash() FROM PUBLIC;


--
-- Name: FUNCTION verify_admin_audit_hash_chain(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.verify_admin_audit_hash_chain() FROM PUBLIC;


--
-- Name: FUNCTION wms_check_cold_bin(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_check_cold_bin() FROM PUBLIC;


--
-- Name: FUNCTION wms_check_dispatch_step(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_check_dispatch_step() FROM PUBLIC;


--
-- Name: FUNCTION wms_check_floor(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_check_floor() FROM PUBLIC;


--
-- Name: FUNCTION wms_check_window(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_check_window() FROM PUBLIC;


--
-- Name: FUNCTION wms_complete_step(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_complete_step() FROM PUBLIC;


--
-- Name: FUNCTION wms_dispatch_guard(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_dispatch_guard() FROM PUBLIC;


--
-- Name: FUNCTION wms_enqueue(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_enqueue() FROM PUBLIC;


--
-- Name: FUNCTION wms_guard_movement(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_guard_movement() FROM PUBLIC;


--
-- Name: FUNCTION wms_guard_rate(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_guard_rate() FROM PUBLIC;


--
-- Name: FUNCTION wms_lock_connection(link uuid, channel text, direction text); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_lock_connection(link uuid, channel text, direction text) FROM PUBLIC;


--
-- Name: FUNCTION wms_lock_dispatch(scope_id uuid, operator_id uuid); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_lock_dispatch(scope_id uuid, operator_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION wms_lock_merchant(site uuid); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_lock_merchant(site uuid) FROM PUBLIC;


--
-- Name: FUNCTION wms_lock_portal(site uuid, actor uuid, region text); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_lock_portal(site uuid, actor uuid, region text) FROM PUBLIC;


--
-- Name: FUNCTION wms_lock_rate_review(site uuid, actor uuid, action text); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_lock_rate_review(site uuid, actor uuid, action text) FROM PUBLIC;


--
-- Name: FUNCTION wms_lock_scope(actor_id uuid, actor_country text, scope_id uuid); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_lock_scope(actor_id uuid, actor_country text, scope_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION wms_lock_variant(owner_id integer, variant_id uuid); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_lock_variant(owner_id integer, variant_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION wms_pending_exports(link uuid, channel text, cursor_id uuid); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_pending_exports(link uuid, channel text, cursor_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION wms_prepare_export(link uuid, channel text, source uuid); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_prepare_export(link uuid, channel text, source uuid) FROM PUBLIC;


--
-- Name: FUNCTION wms_prepared_exports(link uuid, channel text, after_id uuid); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_prepared_exports(link uuid, channel text, after_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION wms_record_charge(site uuid, source_id uuid, closed_day date); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_record_charge(site uuid, source_id uuid, closed_day date) FROM PUBLIC;


--
-- Name: FUNCTION wms_stage_inbound(link uuid, channel text, delivery text, digest_hex text, category text, ref text, related_ref text, sender text, recipient text, isa text, gs text, st text, products text[], amounts bigint[], measures text[]); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_stage_inbound(link uuid, channel text, delivery text, digest_hex text, category text, ref text, related_ref text, sender text, recipient text, isa text, gs text, st text, products text[], amounts bigint[], measures text[]) FROM PUBLIC;


--
-- Name: FUNCTION wms_validate_line(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_validate_line() FROM PUBLIC;


--
-- Name: FUNCTION wms_validate_manifest(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_validate_manifest() FROM PUBLIC;


--
-- Name: FUNCTION wms_verify_variant(); Type: ACL; Schema: public; Owner: baseline_fixture_owner
--

REVOKE ALL ON FUNCTION public.wms_verify_variant() FROM PUBLIC;


--
-- PostgreSQL database dump complete
--


