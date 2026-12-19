package org.example.app.owner;

@Component
public class PetTypeRepositoryTests {
    private PetTypeRepository repo;

    void check() {
        jdbcTemplate.update("DELETE FROM test_only_table");
    }
}
