package com.acme.shop;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface CustomerRepository extends JpaRepository<Customer, Long> {
    @Query("UPDATE customers SET active = false WHERE id = ?1")
    void deactivate(Long id);
}
