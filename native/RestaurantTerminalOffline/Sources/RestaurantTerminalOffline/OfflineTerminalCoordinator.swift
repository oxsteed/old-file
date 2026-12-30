import Foundation
import StripeTerminal

/// The host POS initializes Terminal with its restaurant-bound connection-token
/// provider and connects a supported reader online before an outage. Stripe
/// alone stores card data. This module stores only opaque reconciliation IDs.
public final class OfflineTerminalCoordinator: NSObject, OfflineDelegate {
    public struct Permit: Codable {
        public let id: String
        public let orderId: Int
        public let amountCents: Int
        public let currencyCode: String
        public let stripeAccount: String
        public let expiresAt: Date
        public let captureMethod: String
        public let allowedBrands: [String]
        public let metadata: [String: String]
    }
    public static func decodePermit(_ data: Data) throws -> Permit {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { value in
            let string = try value.singleValueContainer().decode(String.self)
            let formatter = ISO8601DateFormatter(); formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            if let date = formatter.date(from: string) { return date }
            formatter.formatOptions = [.withInternetDateTime]
            if let date = formatter.date(from: string) { return date }
            throw Failure.invalidPermit
        }
        return try decoder.decode(Permit.self, from: data)
    }
    public struct Attempt: Codable {
        public let permitId: String
        public let orderId: Int
        public var intentId: String?
        public var state: String
    }
    public enum Failure: Error { case invalidPermit, readerRequired, unresolvedAttempt, invalidIntent, persistenceFailed, unsupportedBrand }
    /// Must POST to the scoped reconcile endpoint and return only after its
    /// durable acknowledgement. A transport error retains the attempt for retry.
    public typealias Reconcile = (Attempt, @escaping (Result<Void, Error>) -> Void) -> Void
    private let storageURL: URL
    private let reconcile: Reconcile
    private var attempts: [String: Attempt]
    private var forwarding = Set<String>()
    public var onChange: ((Attempt) -> Void)?

    public init(storageURL: URL, reconcile: @escaping Reconcile) throws {
        self.storageURL = storageURL
        self.reconcile = reconcile
        if FileManager.default.fileExists(atPath: storageURL.path) {
            attempts = try JSONDecoder().decode([String: Attempt].self, from: Data(contentsOf: storageURL))
            // A process restart terminates active SDK callbacks; retain the
            // last verified intent reference and expose unknown outcomes.
            for (id, value) in attempts {
                if ["creating", "collecting", "confirming"].contains(value.state) {
                    var recovered = value
                    recovered.state = value.state + "_interrupted"
                    attempts[id] = recovered
                }
            }
        } else { attempts = [:] }
        super.init()
        Terminal.shared.offlineDelegate = self
    }

    private func save(_ attempt: Attempt) throws {
        var updated = attempts
        updated[attempt.permitId] = attempt
        try FileManager.default.createDirectory(at: storageURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        let data = try JSONEncoder().encode(updated)
        try data.write(to: storageURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        attempts = updated
        onChange?(attempt)
    }

    /// Only permits obtained for this checkout while online are eligible. The
    /// server reserves the store/day budget before returning a permit.
    public func collect(permit: Permit, connectedAccount: String, completion: @escaping (Result<Attempt, Error>) -> Void) {
        guard Thread.isMainThread else { DispatchQueue.main.async { self.collect(permit: permit, connectedAccount: connectedAccount, completion: completion) }; return }
        guard permit.expiresAt > Date(), permit.amountCents > 0, permit.captureMethod == "manual",
              permit.stripeAccount == connectedAccount, permit.metadata["offlineId"] == permit.id,
              permit.metadata["food_order_id"] == String(permit.orderId) else { completion(.failure(Failure.invalidPermit)); return }
        guard Terminal.shared.connectedReader != nil else { completion(.failure(Failure.readerRequired)); return }
        guard attempts[permit.id] == nil else { completion(.failure(Failure.unresolvedAttempt)); return }
        do {
            // Build parameters before reserving SDK work. A local builder
            // failure cannot leave a record pretending the SDK was called.
            let parameters = try PaymentIntentParametersBuilder(amount: UInt(permit.amountCents), currency: permit.currencyCode.lowercased())
                .setCaptureMethod(.manual).setMetadata(permit.metadata).build()
            let configuration = try CreateConfigurationBuilder().setOfflineBehavior(.preferOnline).build()
            // Persist BEFORE calling the SDK. A crash or unknown create
            // outcome remains reserved; never create another card intent.
            try save(Attempt(permitId: permit.id, orderId: permit.orderId, intentId: nil, state: "creating"))
            Terminal.shared.createPaymentIntent(parameters, createConfig: configuration) { [weak self] intent, error in
                DispatchQueue.main.async {
                    guard let self else { return }
                    if let error {
                        try? self.advance(permit.id, state: "create_unknown", intentId: intent?.stripeId)
                        completion(.failure(error)); return
                    }
                    guard let intent else {
                        try? self.advance(permit.id, state: "create_unknown")
                        completion(.failure(Failure.invalidIntent)); return
                    }
                    do { try self.advance(permit.id, state: "collecting", intentId: intent.stripeId) }
                    catch { completion(.failure(error)); return }
                    Terminal.shared.collectPaymentMethod(intent) { collected, error in
                        DispatchQueue.main.async {
                            if let error {
                                try? self.advance(permit.id, state: "collection_unknown", intentId: collected?.stripeId ?? intent.stripeId)
                                completion(.failure(error)); return
                            }
                            guard let collected else {
                                try? self.advance(permit.id, state: "collection_unknown", intentId: intent.stripeId)
                                completion(.failure(Failure.invalidIntent)); return
                            }
                            let brand: String
                            switch collected.paymentMethod?.cardPresent?.brand {
                            case .visa: brand = "visa"
                            case .amex: brand = "amex"
                            case .masterCard: brand = "mastercard"
                            case .discover: brand = "discover"
                            default: brand = "unsupported"
                            }
                            guard permit.allowedBrands.contains(brand) else {
                                try? self.advance(permit.id, state: "unsupported_brand", intentId: collected.stripeId ?? intent.stripeId)
                                completion(.failure(Failure.unsupportedBrand)); return
                            }
                            do { try self.advance(permit.id, state: "confirming", intentId: collected.stripeId ?? intent.stripeId) }
                            catch { completion(.failure(error)); return }
                            Terminal.shared.confirmPaymentIntent(collected) { confirmed, error in
                                DispatchQueue.main.async {
                                    if let advanced = self.attempts[permit.id], ["forwarded", "forwarded_to_backend"].contains(advanced.state) {
                                        completion(error.map { .failure($0) } ?? .success(advanced)); return
                                    }
                                    let attempt = Attempt(permitId: permit.id, orderId: permit.orderId, intentId: confirmed?.stripeId ?? collected.stripeId ?? intent.stripeId, state: error == nil ? "queued_for_forwarding" : "requires_reconciliation")
                                    do { try self.save(attempt) } catch { completion(.failure(error)); return }
                                    if let error { completion(.failure(error)) } else { completion(.success(attempt)) }
                                    if attempt.intentId != nil { self.forward(attempt) }
                                }
                            }
                        }
                    }
                }
            }
        } catch { completion(.failure(error)) }
    }

    private func advance(_ permitId: String, state: String, intentId: String? = nil) throws {
        guard var attempt = attempts[permitId] else { throw Failure.invalidPermit }
        // An SDK forwarding callback may already have advanced this intent.
        if ["forwarded", "forwarded_to_backend"].contains(attempt.state) { return }
        attempt.intentId = intentId ?? attempt.intentId
        attempt.state = state
        try save(attempt)
    }

    /// Host reconciliation screens must list all attempts, including those
    /// without an intent ID after an interrupted create. No local discard
    /// or status override is provided.
    public func recoveryAttempts() -> [Attempt] {
        precondition(Thread.isMainThread)
        return attempts.values.sorted { $0.permitId < $1.permitId }
    }

    /// A manager may supply the provider intent reference found for this
    /// permit in the connected Stripe account. The backend must verify the
    /// account, metadata, amount, currency and actual provider status before
    /// acknowledging. This never creates or confirms another intent.
    public func reconcileReference(permitId: String, intentId: String, completion: @escaping (Result<Void, Error>) -> Void) {
        guard Thread.isMainThread else {
            DispatchQueue.main.async { self.reconcileReference(permitId: permitId, intentId: intentId, completion: completion) }; return
        }
        guard var attempt = attempts[permitId], !forwarding.contains(permitId),
              intentId.range(of: "^pi_[A-Za-z0-9]+$", options: .regularExpression) != nil,
              attempt.intentId == nil || attempt.intentId == intentId else {
            completion(.failure(Failure.invalidIntent)); return
        }
        // Do not store an unverified manually-entered reference: a typo must
        // not permanently prevent reconciliation with the correct reference.
        attempt.intentId = intentId
        forwarding.insert(permitId)
        reconcile(attempt) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                self.forwarding.remove(permitId)
                if case .success = result {
                    var acknowledged = attempt
                    acknowledged.state = "forwarded_to_backend"
                    do { try self.save(acknowledged) } catch { completion(.failure(error)); return }
                }
                completion(result)
            }
        }
    }

    private func forward(_ attempt: Attempt) {
        guard attempt.intentId != nil, !forwarding.contains(attempt.permitId) else { return }
        forwarding.insert(attempt.permitId)
        reconcile(attempt) { [weak self] result in DispatchQueue.main.async {
            guard let self else { return }
            self.forwarding.remove(attempt.permitId)
            if case .success = result {
                var acknowledged = attempt; acknowledged.state = "forwarded_to_backend"
                try? self.save(acknowledged)
            }
        }}
    }
    public func retryReconciliation() {
        guard Thread.isMainThread else { DispatchQueue.main.async { self.retryReconciliation() }; return }
        for attempt in attempts.values where attempt.state != "forwarded_to_backend" && !["creating", "collecting", "confirming"].contains(attempt.state) { forward(attempt) }
    }
    public func terminal(_ terminal: Terminal, didChange offlineStatus: OfflineStatus) { retryReconciliation() }
    public func terminal(_ terminal: Terminal, didReportForwardingError error: Error) { /* SDK retains its encrypted queue. */ }
    public func terminal(_ terminal: Terminal, didForwardPaymentIntent intent: PaymentIntent, error: Error?) {
        DispatchQueue.main.async {
            guard let id = intent.metadata?["offlineId"], var attempt = self.attempts[id] else { return }
            attempt.intentId = intent.stripeId
            attempt.state = error == nil ? "forwarded" : "requires_reconciliation"
            do { try self.save(attempt) } catch { return }
            self.forward(attempt)
        }
    }
}
