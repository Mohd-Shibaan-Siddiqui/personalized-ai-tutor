# Operating Systems — Syllabus

Semester 4 · 4 credits

## Course outcomes

Students will be able to explain how an operating system manages processes, memory and files.

## Module 1: Introduction and Processes (10 hrs)

- Operating system services and system calls
- Processes
  - Process states and the process control block
  - Context switch
- Threads: user and kernel threads, multithreading models
- CPU scheduling (FCFS, SJF, Round Robin, Priority)

## Module 2: Synchronization and Deadlocks

- The critical-section problem
- Semaphores and monitors
- Classic problems: producer-consumer, readers-writers, dining philosophers
- Deadlocks
  - Deadlock characterization
  - Prevention and avoidance (Banker's algorithm)
  - Detection and recovery

## Module 3: Memory Management

1. Contiguous allocation
2. Paging
   2.1 Page tables
   2.2 Translation look-aside buffer
3. Segmentation
4. Virtual memory: demand paging, page replacement (FIFO, LRU, Optimal), thrashing

## Module 4: File Systems and Storage

**File system interface**

- File concept, access methods, directory structure

**File system implementation**

- Allocation methods
- Free-space management
- Disk scheduling (FCFS, SSTF, SCAN, C-SCAN)

## References

- Silberschatz, Galvin, Gagne: Operating System Concepts
