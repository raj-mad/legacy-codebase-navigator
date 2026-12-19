package org.example.app.vet;

@Controller
public class VetController {
    private final VetRepository vets;

    public VetController(VetRepository vets) {
        this.vets = vets;
    }

    @GetMapping("/vets")
    public String list() { return "vets"; }
}
