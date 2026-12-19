package org.example.app.owner;

public interface PetTypeRepository extends JpaRepository<PetType, Long> {
    @Query("SELECT ptype FROM PetType ptype ORDER BY ptype.name")
    java.util.List<PetType> findPetTypes();

    @Query(value = "SELECT * FROM visits WHERE pet_id = ?1", nativeQuery = true)
    java.util.List<Object> visitsFor(Long id);
}
