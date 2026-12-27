/* Calls from the engine back to the host. The host enforces the limits: it throws, which unwinds the
   WebAssembly stack without cleanup, and the instance is thrown away. */
#ifndef APTIO_HOOKS_H
#define APTIO_HOOKS_H

#ifdef __cplusplus
extern "C" {
#endif

/* Called for each tree item and before each decompression or hashing job: the host checks the wall clock. */
__attribute__((import_module("env"), import_name("aptio_tick"))) void aptio_tick(void);

/* Called with the number of bytes a decompression is about to produce, or just produced. */
__attribute__((import_module("env"), import_name("aptio_output"))) void aptio_output(unsigned int size);

/* Called when operator new gets no memory. */
__attribute__((import_module("env"), import_name("aptio_out_of_memory"))) void aptio_out_of_memory(void);

#ifdef __cplusplus
}
#endif

#endif
